package services.realtime

import cats.effect.{Clock, IO, Ref}
import cats.effect.testkit.TestControl
import cats.syntax.all.*
import io.circe.{Decoder, Json}
import io.circe.parser.parse
import io.circe.syntax.*
import java.nio.file.{Files, Path}
import java.time.Instant
import java.util.UUID
import org.http4s.{Header, Request, Uri}
import org.http4s.websocket.WebSocketFrame
import org.typelevel.ci.CIString
import scala.compiletime.testing.typeChecks
import scala.concurrent.duration.*
import scodec.bits.ByteVector
import services.agent.objects.AskId
import services.identity.objects.{AccountId, ActorKind, SessionToken}
import services.realtime.objects.*
import services.realtime.routes.WsRoutes
import services.realtime.utils.*
import services.system.objects.{JsonConventions, Timestamp}
import services.world.objects.*

final class GatewaySpec extends munit.CatsEffectSuite:
  override def munitIOTimeout: Duration = 3.minutes

  if java.lang.Boolean.getBoolean("ahc.load") then
    test("独立进程真实并发登录、移动、回执与名单")(GatewayLoadCase.run)

  test("真实 HTTP 登录、WebSocket 移动反馈、接管与注销")(SocketRoundTrip.run)
  test("交接回滚、同页重新授予、请示投递和登录撤销")(GatewayTransactionChecks.run)

  private val revision = AvatarRevision.parse("a" * 32).fold(fail(_), identity)
  private val scene = SceneId.parse("campus").fold(fail(_), identity)
  private val clock = Clock[IO].realTimeInstant.map(Timestamp.fromInstant)
  private val human = ActorKind.Human
  private val start = Timestamp.fromInstant(Instant.EPOCH)
  private val owner = uuid[AccountId](1)
  private val other = uuid[AccountId](2)
  private val presence = Presence(human, None, Some(scene), revision, 1, None, None)
  private val empty = AccountTabs(Vector.empty, None)
  private val first = ConnectionId.fromGenerated(new UUID(0L, 1L))
  private val second = ConnectionId.fromGenerated(new UUID(0L, 2L))
  private val home = ConnectionId.fromGenerated(new UUID(0L, 3L))

  private def uuid[A: Decoder](n: Int): A =
    Json.fromString(new UUID(0L, n.toLong).toString).as[A].fold(throw _, identity)
  private def step(n: Long): WalkSeq = WalkSeq.parse(n).fold(fail(_), identity)
  private def avatar(id: AccountId): AvatarView =
    AvatarView(id, Location(scene, Tile(2, 1)), Facing.E, Controller.Human)
  private def progress(seq: Long): WalkProgress =
    WalkProgress(revision, SelfStatus(avatar(owner), GameRules.default.mpMax, None, None), Some(step(seq)))
  private def create: IO[Peer] =
    Peer.create(owner, _ => true, _ => IO.pure(None), clock, trace = false)

  test("首页不参选，接管与断开稳定保留其他页面的创建次序") {
    val single = TabPolicy.open(TabPolicy.open(empty, home, PageKind.Home, human), first, PageKind.World, human)
    val both = TabPolicy.open(single, second, PageKind.World, human)
    assertEquals(both.tabs.map(_.role), Vector(TabRole.Monitor, TabRole.Pilot, TabRole.Occupied))
    assertEquals(TabPolicy.takeOver(both, home), both)
    val switched = TabPolicy.takeOver(both, second)
    assertEquals(switched.tabs.map(_.id), Vector(home, first, second))
    assertEquals(TabPolicy.changes(both, switched).map(_.id), List(first, second))
    assertEquals(switched.tabs.filter(TabPolicy.receivesSpatialFrames).map(_.id), Vector(second))
    val agent = TabPolicy.assign(switched, ActorKind.Agent)
    assert(agent.tabs.forall(_.role == TabRole.Monitor))
    assertEquals(agent.tabs.filter(TabPolicy.receivesSpatialFrames).map(_.id), Vector(first, second))
    val restored = TabPolicy.assign(TabPolicy.close(switched, second), human)
    assertEquals(restored.tabs.last.role, TabRole.Pilot)
    assert(restored.tabs.last.revision != single.tabs.last.revision)
  }

  test("代次耗尽时重新选举，存活的候选页只推进一代") {
    val last = Tab(first, PageKind.World, TabRole.Pilot, TabRevision.max)
    val next = Tab(second, PageKind.World, TabRole.Occupied, TabRevision.initial)
    val spare = next.copy(id = home)
    val promoted = TabPolicy.takeOver(AccountTabs(Vector(last, next), None), second)
    assertEquals(promoted.tabs.map(_.id), Vector(second))
    assertEquals(promoted.tabs.head.role, TabRole.Pilot)
    assertEquals(Some(promoted.tabs.head.revision), TabRevision.next(TabRevision.initial))
    val exhausted = AccountTabs(Vector(last, next.copy(revision = TabRevision.max), spare), None)
    val result = TabPolicy.takeOver(exhausted, second)
    assertEquals(result.tabs.map(_.id), Vector(home))
    assertEquals(result.tabs.head.role, TabRole.Pilot)
    assertEquals(Some(result.tabs.head.revision), TabRevision.next(TabRevision.initial))
    assertEquals(TabRevision.next(TabRevision.max), None)
  }

  test("只有有效主控获得私有步序，托管旁观者共享坐标") {
    val pilot = Tab(first, PageKind.World, TabRole.Pilot, TabRevision.initial)
    val sample = progress(7)
    assertEquals(PresenceSync.status(pilot, sample).flatMap(_.resolvedThrough), Some(step(7)))
    val monitor = pilot.copy(role = TabRole.Monitor)
    val frame = PresenceSync.status(monitor, sample)
    assertEquals(frame.map(_.self), Some(sample.self))
    assertEquals(frame.flatMap(_.resolvedThrough), None)
    assertEquals(PresenceSync.status(monitor.copy(page = PageKind.Home), sample), None)
    assertEquals(PresenceSync.status(pilot.copy(role = TabRole.Occupied), sample), None)
  }

  test("视野按场景应用，保留同格不同账号，拒绝重复及混场景名单") {
    val me = avatar(owner)
    val a = avatar(other)
    val b = avatar(uuid[AccountId](3))
    val remote = b.copy(location = b.location.copy(scene = SceneId.parse("hall").fold(fail(_), identity)))
    assertEquals(RosterView.visible(me, Set(me.location.tile), List(me, a, b, remote)), List(a, b))
    assertEquals(RosterView.visible(me, Set.empty, List(a)), Nil)
    def roster(items: List[AvatarView]) =
      Json.obj("kind" -> "Roster".asJson, "revision" -> revision.asJson, "avatars" -> items.asJson).as[ServerFrame]
    assert(roster(List(a, b)).isRight)
    assert(roster(List(a, a)).isLeft)
    assert(roster(List(a, remote)).isLeft)
  }

  test("首次终止时间决定断线期限，托管和已离场时不建立宽限") {
    val rules = GameRules.default
    val closed = presence.copy(worldPages = 0)
    def grace(previous: Presence, current: Presence) =
      PresenceSync.graceUntil(Some(previous), current, Some(start), start.plusSeconds(5), rules)
    val until = start.plusSeconds(90)
    assertEquals(grace(presence, closed), Some(until))
    assertEquals(grace(closed.copy(browserGraceUntil = Some(until)), closed), Some(until))
    assertEquals(grace(presence, closed.copy(scene = None)), None)
    val delegated = closed.copy(delegation = ActorKind.Agent, manualUntil = Some(start.plusSeconds(20)))
    assertEquals(grace(presence, delegated), None)
    assertEquals(grace(delegated, closed), Some(until.plusSeconds(5)))
    val gate = AgentGate(closed.copy(browserGraceUntil = Some(until)), Blocker.ordered)
    assert(!PresenceSync.expired(gate, start.plusSeconds(89)))
    assert(PresenceSync.expired(gate, until))
    assert(PresenceSync.expired(gate.copy(presence = delegated), start.plusSeconds(20)))
  }

  test("滑动限额不受心跳影响，重复和倒退的输入被忽略") {
    for
      p <- create
      at <- IO.monotonic
      allowed <- List.fill(15)(p.allowText(at)).sequence
      _ <- p.touch(at)
      denied <- p.allowText(at + 999.millis)
      next <- p.allowText(at + 1.second)
      seq <- List(7L, 7L, 6L, 9L).traverse(n => p.acceptStep(step(n)))
      _ <- IO {
        assert(allowed.forall(identity))
        assert(!denied && next)
        assertEquals(seq, List(true, false, false, true))
      }
    yield ()
  }

  test("会话先到期或上次核准满三秒都立即停止，迟到响应不可复活") {
    TestControl.executeEmbed {
      for
        p <- create
        early <- create
        now <- clock
        at <- IO.monotonic
        _ <- IO.sleep(400.millis)
        _ <- p.confirm(at, now.plusSeconds(30)) *> early.confirm(at, now.plusSeconds(2))
        _ <- IO.sleep(1600.millis)
        one <- clock.flatMap(p.active)
        two <- clock.flatMap(early.active)
        _ <- p.touch(at + 2.seconds)
        _ <- IO.sleep(1.second)
        three <- clock.flatMap(p.active)
        _ <- p.confirm(at + 2.seconds, now.plusSeconds(30))
        four <- clock.flatMap(p.active)
        stopped <- p.ended
        _ <- IO.sleep(5.seconds) *> p.invalidate
        again <- p.ended
        _ <- IO {
          assert(one && !two && !three && !four)
          assertEquals(stopped, Some(now.plusSeconds(3)))
          assertEquals(again, stopped)
        }
      yield ()
    }
  }

  test("终止比已排队消息优先，慢连接独立收到 1013") {
    for
      slow <- Outbox.create
      fast <- Outbox.create
      _ <- slow.batch(List.fill(129)(ServerFrame.CampusChanged))
      _ <- fast.batch(List(ServerFrame.CampusChanged))
      first <- slow.stream.compile.toList
      frame <- fast.stream.take(1).compile.lastOrError
      _ <- IO {
        assertEquals(first, List[WebSocketFrame](Outbox.retry))
        assertEquals(Outbox.retry.closeCode, 1013)
        assertEquals(Outbox.denied.closeCode, 1008)
        assertEquals(Outbox.malformed.closeCode, 1003)
        assertEquals(frame, WebSocketFrame.Text("""{"kind":"CampusChanged"}"""): WebSocketFrame)
      }
    yield ()
  }

  test("仅步序变化仍发回执，MP 自然恢复无需重复推送") {
    val a: ServerFrame.Status = ServerFrame.Status(revision, progress(7).self, Some(step(7)))
    val changed: ServerFrame.Status = a.copy(self = a.self.copy(mp = GameRules.default.entryCost))
    val b: ServerFrame.Status = changed.copy(resolvedThrough = Some(step(8)))
    for
      out <- Outbox.create
      _ <- List(a, a, changed, b).traverse_(status => out.motion(Some(status)))
      _ <- out.pong(WebSocketFrame.Pong(ByteVector(1, 2, 3)))
      frames <- out.stream.take(3).compile.toList
      _ <- IO {
        assertEquals(frames, List[WebSocketFrame](
          WebSocketFrame.Text((a: ServerFrame).asJson.noSpaces),
          WebSocketFrame.Text((b: ServerFrame).asJson.noSpaces),
          WebSocketFrame.Pong(ByteVector(1, 2, 3))))
      }
    yield ()
  }

  test("订阅独立筛选主人、累计丢失并保留最近 256 条") {
    def ask(n: Int) = BusItem.AskClosed(owner, uuid[AskId](n))
    EventBus.resource.use { bus =>
      (bus.subscribe(Some(owner), 256), bus.subscribe(None, 4096)).tupled.use { (personal, all) =>
        for
          _ <- (1 to 300).toList.traverse_(n => bus.publish(ask(n)))
          _ <- (1 to 20).toList.traverse_(n => bus.publish(BusItem.AskClosed(other, uuid[AskId](n))))
          _ <- bus.publish(BusItem.SelfChanged(owner))
          items <- personal.take(2).compile.toList
          global <- all.take(321).compile.toList
          _ <- IO {
            val count = (1 to 44).foldLeft(DroppedCount.zero)((n, _) => DroppedCount.increment(n))
            assertEquals(items, List(BusDelivery(count, ask(45)), BusDelivery(count, ask(46))))
            assert(global.forall(_.dropped == DroppedCount.zero))
            assertEquals(global.last.item, BusItem.SelfChanged(owner): BusItem)
            assertEquals(DroppedCount.increment(DroppedCount.max), DroppedCount.max)
          }
        yield ()
      }
    }
  }

  test("总线并发发布保持全局顺序，关闭时唤醒等待者") {
    EventBus.resource.use { bus =>
      (bus.subscribe(None, 1024), bus.subscribe(None, 1024)).tupled.use { (a, b) =>
        for
          _ <- (1 to 1000).toList.parTraverse_(i => bus.publish(BusItem.AskClosed(owner, uuid[AskId](i))))
          left <- a.take(1000).compile.toList
          right <- b.take(1000).compile.toList
          wait <- a.compile.toList.start
          _ <- bus.close
          remaining <- wait.joinWithNever
          _ <- IO {
            assertEquals(left, right)
            assertEquals(remaining, Nil)
          }
        yield ()
      }
    }
  }

  test("页面与凭证解析拒绝未知视图、重复 Cookie 和混合凭证") {
    def req(url: String) = Request[IO](uri = Uri.unsafeFromString(url))
    def cookie(value: String) = Header.Raw(CIString("Cookie"), value)
    assertEquals(WsRoutes.page(req("/ws")), Right(PageKind.World))
    assertEquals(WsRoutes.page(req("/ws?view=home")), Right(PageKind.Home))
    List("?view", "?view=", "?view=world", "?view=home&view=home").foreach(q =>
      assert(WsRoutes.page(req("/ws" + q)).isLeft))
    val session = req("/ws").putHeaders(cookie("x=1; ahc_session=test"))
    assertEquals(WsRoutes.session(session), Some(SessionToken.fromCookie("test")))
    assertEquals(WsRoutes.session(req("/ws").putHeaders(cookie("ahc_session=test; ahc_session="))), None)
    assertEquals(WsRoutes.session(session.putHeaders(Header.Raw(CIString("Authorization"), "Bearer x"))), None)
  }

  test("跨端契约样本逐一往返，重复键在分发前拒绝") {
    val path = Path.of("..", "contract", "test-vectors", "ws-frames.json")
    val vectors = parse(Files.readString(path)).fold(throw _, identity).hcursor
    def samples(key: String) = vectors.get[List[Json]](key).fold(throw _, identity)
    samples("client").foreach(raw =>
      assertEquals(SocketProtocol.decodeFrame(raw.noSpaces).map(_.asJson), Right(raw)))
    samples("server").foreach(raw =>
      assertEquals(JsonConventions.decodeStrict[ServerFrame](raw.noSpaces).map(_.asJson), Right(raw)))
    samples("invalid").foreach { raw =>
      assert(SocketProtocol.decodeFrame(raw.noSpaces).isLeft)
      assert(JsonConventions.decodeStrict[ServerFrame](raw.noSpaces).isLeft)
    }
    val walk = samples("client").head.noSpaces
    assert(SocketProtocol.decodeFrame(walk.replace("\"direction\":", "\"direction\":\"E\",\"direction\":")).isLeft)
    assert(SocketProtocol.decodeFrame("""{"kind":"TakeOver","kind":"TakeOver"}""").isLeft)
  }

  test("类型层拒绝伪造授予、多人请示、普通心跳和接管进入 live") {
    assert(typeChecks("""PageGrant.Pilot(PilotLeaseId.issued(java.util.UUID.randomUUID()))"""))
    assert(!typeChecks("""PageGrant.Monitor(PilotLeaseId.issued(java.util.UUID.randomUUID()))"""))
    assert(!typeChecks("""(e: Event) => BusItem.Domain(Set.empty[AccountId], e)"""))
    assert(!typeChecks("""(id: AskId) => BusItem.AskClosed(Set.empty[AccountId], id)"""))
    assert(!typeChecks("""(o: Outbox) => o.pong(WebSocketFrame.Text("Pong"))"""))
    assert(!typeChecks("""val input: ClientFrame.Walk | ClientFrame.StopWalk = ClientFrame.TakeOver"""))
  }
