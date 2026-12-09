package ahc.infrastructure

import ahc.shared.ApiJson.*
import ahc.shared.CommandError
import ahc.shared.JsonConventions.given
import cats.data.Kleisli
import cats.effect.IO
import io.circe.Codec
import io.circe.syntax.*
import org.http4s.{HttpApp, HttpRoutes, MediaType, Method, Request, Response, StaticFile, Status}
import org.http4s.headers.`Content-Type`
import org.typelevel.ci.CIString
import sttp.tapir.*

import java.net.{Inet4Address, NetworkInterface, URI}
import scala.jdk.CollectionConverters.*
import scala.util.Try

final case class LanInfo(urls: List[String]) derives Codec.AsObject, Schema

object LanHttp:
  val info = endpoint.get.in("api" / "v1" / "lan" / "info").out(jsonBody[LanInfo])
    .tag("lan").summary("查询可分享的局域网地址")

  private def privateIPv4(host: String): Boolean =
    val parts = host.split("\\.", -1).toList
    parts.length == 4 && parts.forall(s => s.toIntOption.exists(n => n >= 0 && n <= 255 && n.toString == s)) &&
      (parts.head == "10" || (parts.head == "172" && (16 to 31).contains(parts(1).toInt)) ||
        (parts.head == "192" && parts(1) == "168"))

  def addresses(port: Int): IO[LanInfo] = IO.blocking {
    val urls = NetworkInterface.getNetworkInterfaces.asScala.filter(_.isUp)
      .flatMap(_.getInetAddresses.asScala.collect { case ip: Inet4Address => ip.getHostAddress })
      .filter(privateIPv4).toList.distinct.map(host => s"http://$host:$port")
    LanInfo(urls)
  }

  private def address(value: String): Option[(String, Int)] =
    Try(new URI(value).parseServerAuthority()).toOption.flatMap { uri =>
      val port = if uri.getPort == -1 then 80 else uri.getPort
      Option(uri.getHost).map(_.toLowerCase(java.util.Locale.ROOT)).filter { host =>
        "http".equalsIgnoreCase(uri.getScheme) && uri.getRawUserInfo == null && uri.getRawPath == "" &&
          uri.getRawQuery == null && uri.getRawFragment == null && !uri.getRawAuthority.endsWith(":") &&
          port > 0 && port <= 65535 &&
          (host == "localhost" || host == "127.0.0.1" || privateIPv4(host))
      }.map(_ -> port)
    }

  private def values(request: Request[IO], name: String): List[String] =
    request.headers.get(CIString(name)).toList.flatMap(_.toList.map(_.value))

  private def host(request: Request[IO]): Option[(String, Int)] = values(request, "Host") match
    case value :: Nil => address("http://" + value)
    case _ => None

  def validOrigin(request: Request[IO], required: Boolean): Boolean =
    host(request).exists { target =>
      values(request, "Origin") match
        case Nil => !required // Native clients still have to pass the API's CSRF header check.
        case origin :: Nil => address(origin).contains(target)
        case _ => false
    }

  def guard(app: HttpApp[IO]): HttpApp[IO] = Kleisli { request =>
    if validOrigin(request, required = false) then app.run(request)
    else
      val error: CommandError = CommandError.Forbidden("origin")
      IO.pure(Response[IO](Status.Forbidden).withEntity(error.asJson.noSpaces)
        .withContentType(`Content-Type`(MediaType.application.json)))
  }

  private val skillFiles = Set("SKILL.md", "ahc.mjs", "ahc-mcp.mjs", "tools.json", "version.json")

  val assets: HttpRoutes[IO] = HttpRoutes.of[IO] {
    case req if req.method == Method.GET || req.method == Method.HEAD =>
      val parts = req.pathInfo.segments.map(_.decoded()).toList
      def file(path: String): IO[Response[IO]] =
        StaticFile.fromResource[IO](path, Some(req)).getOrElse(Response[IO](Status.NotFound))
      parts match
        case "skill" :: name :: Nil if skillFiles(name) => file("/lan/skill/" + name)
        case _ if parts.exists(s => s == "." || s == ".." || s.exists(c => c == '/' || c == '\\' || c == '%' || c < ' ')) =>
          IO.pure(Response[IO](Status.NotFound))
        case ("api" | "ws" | "skill") :: _ => IO.pure(Response[IO](Status.NotFound))
        case "assets" :: _ => file("/lan/web/" + parts.mkString("/"))
        case _ if parts.lastOption.exists(_.contains('.')) =>
          StaticFile.fromResource[IO]("/lan/web/" + parts.mkString("/"), Some(req))
            .getOrElseF(file("/lan/web/index.html"))
        case _ => file("/lan/web/index.html")
  }
