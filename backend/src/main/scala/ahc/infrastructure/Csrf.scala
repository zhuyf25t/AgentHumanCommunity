package ahc.infrastructure

import ahc.shared.CommandError
import cats.data.Kleisli
import cats.effect.IO
import io.circe.syntax.*
import org.http4s.{HttpApp, MediaType, Method, Response, Status}
import org.http4s.headers.`Content-Type`
import org.typelevel.ci.CIString

/** 在读取请求体与执行端点之前校验所有 API 写请求（README §13.2）。 */
object Csrf:
  private val writeMethods = Set(Method.POST, Method.PUT, Method.PATCH, Method.DELETE)
  private val headerName   = CIString("X-AHC-CSRF")

  def apply(app: HttpApp[IO]): HttpApp[IO] = Kleisli { request =>
    val isApiWrite = writeMethods.contains(request.method) && request.pathInfo.segments.headOption.exists(_.decoded() == "api")
    if isApiWrite && !request.headers.get(headerName).exists(_.toList.map(_.value) == List("1")) then
      val error: CommandError = CommandError.Forbidden("csrf")
      IO.pure(Response[IO](Status.Forbidden).withEntity(error.asJson.noSpaces).withContentType(`Content-Type`(MediaType.application.json)))
    else app.run(request)
  }
