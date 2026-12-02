package ahc.infrastructure

import cats.data.Kleisli
import cats.effect.IO
import cats.syntax.all.*
import munit.CatsEffectSuite
import org.http4s.{Header, Headers, HttpApp, Method, Request, Response, Status, Uri}
import org.typelevel.ci.CIString

class LanHttpSpec extends CatsEffectSuite:
  private val ok: HttpApp[IO] = Kleisli(_ => IO.pure(Response[IO](Status.Ok)))
  private val guarded = LanHttp.guard(Csrf(ok))

  private def write(host: String, origins: List[String], csrf: Boolean = true): Request[IO] =
    val fields = List("Host" -> host) ++ origins.map("Origin" -> _) ++ Option.when(csrf)("X-AHC-CSRF" -> "1")
    Request[IO](Method.POST, Uri.unsafeFromString("/api/v1/test")).withHeaders(
      Headers(fields.map((name, value) => Header.Raw(CIString(name), value))))

  test("LAN same-origin browser writes and WebSocket origins accept loopback and all private IPv4 ranges") {
    List("localhost", "127.0.0.1", "10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.23").traverse_ { ip =>
      val req = write(s"$ip:8765", List(s"http://$ip:8765"))
      assert(LanHttp.validOrigin(req, required = true), ip)
      guarded.run(req).map(response => assertEquals(response.status, Status.Ok, ip))
    }
  }

  test("LAN rejects public Host even without Origin and rejects foreign or malformed origins") {
    val requests = List("8.8.8.8", "172.15.0.1", "172.32.0.1", "example.org").flatMap { host =>
      List(write(host, Nil), write(host, List(s"http://$host")))
    } ++ List("http://example.org:8765", "http://192.168.1.24:8765", "http://192.168.1.23:80",
      "https://192.168.1.23:8765", "null", "http://user@192.168.1.23:8765").map { origin =>
      write("192.168.1.23:8765", List(origin))
    } ++ List(write("localhost", List("http://localhost", "http://localhost")))
    requests.traverse_ { req =>
      assert(!LanHttp.validOrigin(req, required = true))
      guarded.run(req).map(response => assertEquals(response.status, Status.Forbidden))
    }
  }

  test("native clients retain CSRF checks and WebSocket upgrades require an explicit Origin") {
    val req = write("localhost:8765", Nil)
    assert(!LanHttp.validOrigin(req, required = true))
    for
      allowed <- guarded.run(req)
      denied <- guarded.run(write("localhost:8765", Nil, csrf = false))
    yield
      assertEquals(allowed.status, Status.Ok)
      assertEquals(denied.status, Status.Forbidden)
  }
