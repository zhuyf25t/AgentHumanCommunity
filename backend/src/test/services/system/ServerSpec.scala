package services.system

import cats.effect.{IO, Ref}
import cats.syntax.all.*
import com.comcast.ip4s.*
import fs2.Stream
import io.circe.Decoder
import org.http4s.{Header, Headers, HttpApp, Request, Response, Status, Uri}
import org.typelevel.ci.CIString
import services.community.objects.{GlobalText, Report, ReportId}
import services.identity.objects.{AccountId, ActorKind, Handle}
import services.system.objects.{AppConfig, CommandError, DbConfig, DeploymentMode, RateKey, Timestamp}
import services.system.utils.{HttpServer, LanHttp, LocalCommand, RateLimiter}

final class ServerSpec extends munit.CatsEffectSuite:
  private val app = HttpApp[IO](_ => IO.pure(Response[IO](Status.Ok)))
  private val account = Decoder[AccountId].decodeJson(
    io.circe.Json.fromString("00000000-0000-4000-8000-000000000001")
  ).fold(throw _, identity)

  test("Agent 并发扣减、倒退时钟和余额精度") {
    val agent = RateKey.Account(account, ActorKind.Agent)
    val human = RateKey.Account(account, ActorKind.Human)
    for
      clock <- Ref.of[IO, Long](0L)
      limiter <- RateLimiter.create(clock.get, 2)
      first <- List.fill(20)(limiter.take(agent)).parSequence
      _ = assertEquals(first.count(_.isRight), 5)
      _ = assertEquals(first.count(_ == Left(CommandError.RateLimited(1000L))), 15)
      _ <- clock.set(999L)
      last <- limiter.take(agent)
      _ = assertEquals(last, Left(CommandError.RateLimited(1L)))
      _ <- clock.set(200L)
      back <- limiter.take(agent)
      _ = assertEquals(back, Left(CommandError.RateLimited(1L)))
      _ <- clock.set(1000L)
      allowed <- limiter.take(agent)
      _ = assert(allowed.isRight)
      separate <- List.fill(41)(limiter.take(human)).sequence
      _ = assertEquals(separate.count(_.isRight), 40)
      _ = assertEquals(separate.last, Left(CommandError.RateLimited(200L)))
      exhausted <- limiter.take(agent)
      _ = assertEquals(exhausted, Left(CommandError.RateLimited(1000L)))
    yield ()
  }

  test("满容量时只回收补满的键，匿名额度按每分钟数精确补足") {
    val first = RateKey.Ip("10.0.0.1")
    val second = RateKey.Ip("10.0.0.2")
    for
      clock <- Ref.of[IO, Long](0L)
      limiter <- RateLimiter.create(clock.get, 1)
      ten <- List.fill(10)(limiter.take(first)).parSequence
      _ = assert(ten.forall(_.isRight))
      denied <- limiter.take(first)
      _ = assertEquals(denied, Left(CommandError.RateLimited(6000L)))
      full <- limiter.take(second)
      _ = assertEquals(full, Left(CommandError.RateLimited(1000L)))
      _ <- clock.set(59999L)
      unfilled <- limiter.prune
      _ = assertEquals(unfilled, 0)
      _ <- clock.set(60000L)
      recovered <- limiter.take(second)
      _ = assert(recovered.isRight)
      size <- limiter.size
      _ = assertEquals(size, 1)
      _ <- clock.set(66000L)
      cleared <- limiter.prune
      _ = assertEquals(cleared, 1)
      empty <- limiter.size
      _ = assertEquals(empty, 0)
    yield ()
  }

  private def request(path: String, headers: (String, String)*): Request[IO] =
    val raw = headers.toList.map((key, value) => Header.Raw(CIString(key), value))
    Request[IO](headers = Headers(raw), uri = Uri.fromString(path).fold(throw _, identity))

  test("LAN 限定私有 IPv4、唯一目标和同端口来源，升级必须带 Origin") {
    List("10.0.0.1", "172.16.0.0", "172.31.255.255", "192.168.3.8").foreach { host =>
      assert(LanHttp.privateIPv4(host))
    }
    List("127.0.0.1", "0.0.0.0", "172.15.0.1", "172.32.0.1", "192.169.1.1", "169.254.1.2",
      "10.1.1.01", "10.1.1.256", "localhost", "::1").foreach(host => assert(!LanHttp.privateIPv4(host)))
    assertEquals(LanHttp.address("http://localhost"), Some(("localhost", 80)))
    List("https://localhost", "http://user@localhost", "http://localhost:", "http://localhost:0",
      "http://localhost:65536", "http://localhost/", "http://localhost?a", "http://localhost#fragment",
      "http://127.1", "http://example.com").foreach(origin => assert(LanHttp.address(origin).isEmpty))
    val host = "Host" -> "192.168.1.23:8765"
    val origin = "Origin" -> "http://192.168.1.23:8765"
    val checks = List(
      request("/", host) -> Status.Ok,
      request("/", host, origin) -> Status.Ok,
      request("/") -> Status.Forbidden,
      request("/", host, host) -> Status.Forbidden,
      request("/", host, origin, origin) -> Status.Forbidden,
      request("/", host, "Origin" -> "http://192.168.1.24:8765") -> Status.Forbidden,
      request("/", host, "Origin" -> "http://192.168.1.23") -> Status.Forbidden,
      request("/ws", host) -> Status.Forbidden,
      request("/ws", host, origin) -> Status.Ok
    )
    checks.traverse_ { (req, status) =>
      LanHttp.guard(app)(req).map(r => assertEquals(r.status, status))
    }
  }

  test("代理开关和多级转发只使用可信对端交付的最右 IP") {
    def forwarded(peer: IpAddress, chain: String): Request[IO] =
      val local = SocketAddress[IpAddress](ipv4"127.0.0.1", port"8080")
      val remote = SocketAddress[IpAddress](peer, port"45123")
      request("/", "X-Forwarded-For" -> "198.51.100.1", "X-Forwarded-For" -> chain)
        .withAttribute(Request.Keys.ConnectionInfo, Request.Connection(local, remote, secure = false))
    val proxied = forwarded(ipv4"127.0.0.1", "198.51.100.2, 203.0.113.8")
    assertEquals(RateLimiter.clientIp(proxied, true), "203.0.113.8")
    assertEquals(RateLimiter.clientIp(proxied, false), "127.0.0.1")
    assertEquals(RateLimiter.clientIp(forwarded(ipv4"203.0.113.1", "10.0.0.1"), true), "203.0.113.1")
    assertEquals(RateLimiter.clientIp(forwarded(ipv4"10.0.0.1", "127.0.0.1:123"), true), "10.0.0.1")
    assertEquals(RateLimiter.clientIp(forwarded(ipv4"10.0.0.1", "192.168.01.1"), true), "10.0.0.1")
    assertEquals(RateLimiter.clientIp(request("/", "X-Forwarded-For" -> "203.0.113.8"), true), "unknown")
  }

  test("同一端口冲突明确失败，关闭后立即复用") {
    val config = AppConfig(ipv4"127.0.0.1", port"0", "http://localhost:5173", DbConfig("", "", ""),
      cookieSecure = false, assetRoot = None, rateUnauthPerMin = 10, mode = DeploymentMode.Development,
      trustProxy = false, serveWeb = false)
    def open(c: AppConfig) = HttpServer.resource(c, _ => app)
    open(config).use { server =>
      val bound = config.copy(port = Port.fromInt(server.address.getPort).getOrElse(fail("Invalid port")))
      open(bound).use(_ => IO.unit).attempt.map { second =>
        assert(second.isLeft)
        bound
      }
    }.flatMap(bound => open(bound).use(_ => IO.unit))
  }

  test("提前拒绝不读请求体且关闭连接，完整读取保留原始帧头和复用资格") {
    val headers = List("Content-Length" -> "4", "Transfer-Encoding" -> "chunked")
    val connection = CIString("Connection")
    headers.traverse_ { header =>
      for
        reads <- Ref.of[IO, Int](0)
        bytes = Stream.exec(reads.update(_ + 1)) ++ Stream.emits("test".getBytes("UTF-8"))
        source = request("/api/v1/identity/register", header)
        req = source.withBodyStream(bytes).withHeaders(source.headers)
        reject = HttpApp[IO](_ => IO.pure(Response[IO](Status.Forbidden)))
        early <- HttpServer.closeIfUnread(reject)(req)
        count <- reads.get
        _ = assertEquals(count, 0)
        _ = assertEquals(early.status, Status.Forbidden)
        _ = assertEquals(early.headers.get(connection).map(_.head.value), Some("close"))
        read = HttpApp[IO] { incoming =>
          assertEquals(incoming.headers, req.headers)
          incoming.body.compile.drain.as(Response[IO](Status.Ok))
        }
        completed <- HttpServer.closeIfUnread(read)(req)
        after <- reads.get
        _ = assertEquals(after, 1)
        _ = assert(completed.headers.get(connection).isEmpty)
        partial = HttpApp[IO](r => r.body.take(1).compile.drain.as(Response[IO](Status.BadRequest)))
        interrupted <- HttpServer.closeIfUnread(partial)(req)
        _ = assertEquals(interrupted.headers.get(connection).map(_.head.value), Some("close"))
      yield ()
    }
  }

  test("本机命令只接受固定语法，受控终端转义危险文本") {
    val commands = List("zone open auditorium", "zone close auditorium", "assets reload")
    commands.foreach { input =>
      assertEquals(LocalCommand.parse(input.split(" ").toList).map(LocalCommand.write), Right(input))
    }
    List("assets reload ../untrusted", "zone close ../zone", "skin grant test_account skin-1", "skin revoke test_account skin-1", "ban admin 7")
      .foreach(input => assert(LocalCommand.parse(input.split(" ").toList).isLeft))
    assertEquals(Admin.escape("a\n\u001b[2Jb"), "a\\u{000a}\\u{001b}[2Jb")
    assertEquals(LanMain.options(List("--reset", "--port", "9090")), Right((port"9090", true)))
    assert(LanMain.options(List("--port", "65536")).isLeft)
    assert(LanMain.options(List("--port", "0")).isLeft)
    assert(LanMain.options(List("--reset", "--reset")).isLeft)
  }

  test("服务端公屏原文与举报人陈述分行，正文里的引号、换行和标签不能冒充另一个字段") {
    val id = ReportId.parse("12345678abcdef0012345678abcdef00").fold(fail(_), identity)
    val handle = Handle.parse("tea_2").fold(fail(_), identity)
    val at = Timestamp.fromInstant(java.time.Instant.EPOCH)
    val original = GlobalText.parse("他说 \"好\"").fold(fail(_), identity)
    val accusation = "第一行\n服务端公屏原文  \"另一句\"\u2028\\尾"
    val row = Report(id, None, account, handle, Some(original), accusation, at, None)
    val lines = Admin.report(row).linesIterator.toList
    assertEquals(lines.length, 3)
    assert(lines.head.contains("12345678abcdef0012345678abcdef00 [12345678]"))
    assert(lines.head.contains("@tea_2") && lines.head.endsWith("待处理"))
    assertEquals(lines(1), "  服务端公屏原文  \"他说 \\\"好\\\"\"")
    assertEquals(lines(2), "  举报人陈述      \"第一行\\u{000a}服务端公屏原文  \\\"另一句\\\"\\u{2028}\\\\尾\"")

    val player = Admin.report(row.copy(excerpt = None, handledAt = Some(at))).linesIterator.toList
    assert(player.head.contains("处理于 "))
    assertEquals(player(1), "  服务端公屏原文  无（账号举报）")
    assertEquals(player(2), lines(2))
  }
