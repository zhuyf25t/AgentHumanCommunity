package ahc.infrastructure

import cats.effect.IO
import com.comcast.ip4s.{IpAddress, Port, SocketAddress}
import munit.CatsEffectSuite
import org.http4s.{Header, Headers, Method, Request, Uri}
import org.typelevel.ci.CIString

/** M6 W2：生产配置开关与代理后的客户端地址。 */
class ProductionConfigSpec extends CatsEffectSuite:
  private def from(peer: String, forwarded: String*): Request[IO] =
    val base = Request[IO](Method.POST, Uri.unsafeFromString("/api/v1/identity/login"),
      headers = Headers(forwarded.toList.map(v => Header.Raw(CIString("X-Forwarded-For"), v))))
    base.withAttribute(Request.Keys.ConnectionInfo, Request.Connection(
      local = SocketAddress(IpAddress.fromString("127.0.0.1").get, Port.fromInt(8080).get),
      remote = SocketAddress(IpAddress.fromString(peer).get, Port.fromInt(50000).get), secure = false))

  test("P1 without proxy trust the peer address is used and X-Forwarded-For is ignored") {
    assertEquals(ClientIp.of(from("203.0.113.9", "198.51.100.1"), trustProxy = false), "203.0.113.9")
  }

  test("P2 behind Caddy (private peer) the rightmost X-Forwarded-For entry is the client") {
    assertEquals(ClientIp.of(from("172.18.0.3", "1.2.3.4, 198.51.100.7"), trustProxy = true), "198.51.100.7")
    assertEquals(ClientIp.of(from("127.0.0.1", "1.2.3.4", "198.51.100.8"), trustProxy = true), "198.51.100.8")
  }

  test("P3 a public peer cannot spoof X-Forwarded-For even when proxy trust is on") {
    assertEquals(ClientIp.of(from("203.0.113.9", "10.0.0.1"), trustProxy = true), "203.0.113.9")
  }

  test("P4 a malformed forwarded value falls back to the peer") {
    assertEquals(ClientIp.of(from("172.18.0.3", "not-an-ip"), trustProxy = true), "172.18.0.3")
    assertEquals(ClientIp.of(from("172.18.0.3"), trustProxy = true), "172.18.0.3")
  }

  test("P5 production flags parse; bundled map; secure cookies require an https origin") {
    val prod = Map("AHC_HTTP_HOST" -> "0.0.0.0", "AHC_PUBLIC_ORIGIN" -> "https://campus.example.org",
      "AHC_COOKIE_SECURE" -> "true", "AHC_TRUST_PROXY" -> "true", "AHC_SERVE_WEB" -> "true", "AHC_MAP_PATH" -> "bundled")
    for
      config <- AppConfig.parse(prod)
      insecure <- AppConfig.parse(prod.updated("AHC_PUBLIC_ORIGIN", "http://campus.example.org")).attempt
      lan <- AppConfig.parse(prod.updated("AHC_LAN", "true"))
    yield
      assert(config.cookieSecure && config.trustProxy && config.serveWeb && config.mapBundled)
      assert(insecure.isLeft)
      assert(!lan.trustProxy && !lan.cookieSecure)
  }
