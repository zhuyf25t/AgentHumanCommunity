package services.system.routes

import cats.data.Kleisli
import cats.effect.IO
import org.http4s.{HttpApp, Method, Request}
import org.typelevel.ci.CIString
import services.system.objects.{AppConfig, CommandError, DeploymentMode, ForbiddenReason}
import services.system.utils.LanHttp

object Csrf:
  private val writes = Set(Method.POST, Method.PUT, Method.PATCH, Method.DELETE)
  private val csrf = CIString("X-AHC-CSRF")
  private val origin = CIString("Origin")

  private[system] def apply(app: HttpApp[IO])(using config: AppConfig): HttpApp[IO] =
    Kleisli { req =>
      val check = writes(req.method) && req.pathInfo.segments.headOption.exists(_.decoded() == "api")
      if !check then app(req)
      else if req.headers.get(origin).isDefined && !checkOrigin(req, config) then
        IO.pure(HttpErrors.response(CommandError.Forbidden(ForbiddenReason.Origin)))
      else if req.headers.get(csrf).map(_.toList.map(_.value)) != Some(List("1")) then
        IO.pure(HttpErrors.response(CommandError.Forbidden(ForbiddenReason.Csrf)))
      else app(req)
    }

  def checkOrigin(request: Request[IO], config: AppConfig): Boolean =
    config.mode match
      case DeploymentMode.LAN => LanHttp.validOrigin(request, required = true)
      case DeploymentMode.Development | DeploymentMode.Production =>
        request.headers.get(origin).exists(_.toList.map(_.value) == List(config.publicOrigin))
