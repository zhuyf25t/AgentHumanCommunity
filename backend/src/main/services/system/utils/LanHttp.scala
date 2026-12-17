package services.system.utils

import cats.effect.IO
import com.comcast.ip4s.Ipv4Address
import org.http4s.{HttpApp, Request}
import org.typelevel.ci.CIString
import services.system.objects.{CommandError, ForbiddenReason}
import services.system.routes.HttpErrors

private[system] object LanHttp:
  private val Host = CIString("Host")
  private val Origin = CIString("Origin")
  private val Upgrade = CIString("Upgrade")
  private val Authority = """(localhost|[0-9.]{7,15})(?::([0-9]{1,5}))?""".r

  private[system] def privateIPv4(host: String): Boolean =
    Ipv4Address.fromString(host).filter(_.toString == host).exists { address =>
      val bytes = address.toBytes
      val a = bytes(0) & 255
      val b = bytes(1) & 255
      a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168)
    }

  private def target(raw: String): Option[(String, Int)] =
    raw match
      case Authority(host, rawPort)
          if host == "localhost" || host == "127.0.0.1" || privateIPv4(host) =>
        Option(rawPort).fold(Option(80))(_.toIntOption.filter(p => p >= 1 && p <= 65535))
          .map(port => (host, port))
      case _ => None

  private[system] def address(raw: String): Option[(String, Int)] =
    if raw.startsWith("http://") then target(raw.drop(7)) else None

  private[system] def validOrigin(request: Request[IO], required: Boolean): Boolean =
    val headers = request.headers.headers
    val hosts = headers.collect { case h if h.name == Host => h.value }
    val origins = headers.collect { case h if h.name == Origin => h.value }
    hosts match
      case List(raw) => target(raw).exists { expected =>
        origins match
          case Nil => !required
          case List(origin) => address(origin).contains(expected)
          case _ => false
      }
      case _ => false

  private[system] def guard(app: HttpApp[IO]): HttpApp[IO] =
    HttpApp[IO] { request =>
      val ws = request.pathInfo.segments.map(_.decoded()) == Vector("ws") ||
        request.headers.headers.exists(h => h.name == Upgrade && h.value.equalsIgnoreCase("websocket"))
      if validOrigin(request, required = ws) then app(request)
      else IO.pure(HttpErrors.response(CommandError.Forbidden(ForbiddenReason.Origin)))
    }
