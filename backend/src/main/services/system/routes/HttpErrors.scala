package services.system.routes

import cats.effect.IO
import io.circe.{CursorOp, DecodingFailure}
import io.circe.syntax.*
import java.time.Instant
import org.http4s.{MediaType, Response, Status}
import org.http4s.headers.`Content-Type`
import services.system.objects.*
import services.world.objects.{Blocker, Mp}
import sttp.model.StatusCode
import sttp.monad.MonadError
import sttp.tapir.{DecodeResult, EndpointIO, EndpointInput, EndpointOutput, statusCode}
import sttp.tapir.server.interceptor.DecodeFailureContext
import sttp.tapir.server.interceptor.decodefailure.DecodeFailureHandler
import sttp.tapir.server.model.ValuedEndpointOutput

object HttpErrors:
  def status(error: CommandError): StatusCode = error match
    case CommandError.Invalid(_, _) => StatusCode.BadRequest
    case CommandError.Unauthenticated => StatusCode.Unauthorized
    case CommandError.Forbidden(_) => StatusCode.Forbidden
    case CommandError.NotFound(_) => StatusCode.NotFound
    case CommandError.Conflict(_) => StatusCode.Conflict
    case CommandError.OutOfRange(_) | CommandError.NotEnoughMp(_, _) => StatusCode.UnprocessableEntity
    case CommandError.Paused(_) => StatusCode.Locked
    case CommandError.Cooldown(_) | CommandError.RateLimited(_) => StatusCode.TooManyRequests

  val statusByKind: Map[String, Int] =
    List[CommandError](
      CommandError.Invalid("body", "Invalid input"), CommandError.Unauthenticated,
      CommandError.Forbidden(ForbiddenReason.Csrf), CommandError.NotFound("account"),
      CommandError.Conflict(ConflictReason.StaleWorld), CommandError.OutOfRange(0.0),
      CommandError.NotEnoughMp(Mp.zero, Mp.zero), CommandError.Paused(List(Blocker.AgentOffline)),
      CommandError.Cooldown(Timestamp.fromInstant(Instant.EPOCH)), CommandError.RateLimited(1L)
    ).map(error => error.productPrefix -> status(error).code).toMap

  val output: EndpointOutput[CommandError] =
    statusCode.and(JsonConventions.jsonBody[CommandError])
      .map(_._2)(error => (status(error), error))

  def response(error: CommandError): Response[IO] =
    val body = JsonConventions.jsonPrinter.print(error.asJson)
    val code = Status.fromInt(status(error).code).fold(throw _, identity)
    Response[IO](code).withEntity(body).putHeaders(`Content-Type`(MediaType.application.json))

  // A decode error may contain sensitive data. Only allow known field names out.
  private def bodyField(context: DecodeFailureContext): String =
    context.failure match
      case DecodeResult.Error(_, e: DecodingFailure) =>
        val key = e.history.collectFirst { case CursorOp.DownField(name) => name }
        (context.endpoint.info.name, key) match
          case (Some("SayGlobal"), Some("text")) => "text"
          case (Some("Report"), Some("reason")) => "reason"
          case (Some("Report"), _) => "target"
          case _ => "body"
      case _ => "body"

  private[system] val decodeFailures: DecodeFailureHandler[IO] = new DecodeFailureHandler[IO]:
    def apply(context: DecodeFailureContext)(using MonadError[IO]): IO[Option[ValuedEndpointOutput[?]]] =
      def reject(field: String): IO[Option[ValuedEndpointOutput[?]]] =
        IO.pure(Some(ValuedEndpointOutput(output, CommandError.Invalid(field, "请求值缺失、重复或格式不正确"))))
      context.failingInput match
        case _: EndpointIO.Body[?, ?] => reject(bodyField(context))
        case input: EndpointInput.Query[?] => reject(input.name)
        case input: EndpointInput.PathCapture[?] if context.failure != DecodeResult.Missing =>
          reject(input.name.getOrElse("path"))
        case _: EndpointIO.Headers[?] => reject("credentials")
        case input: EndpointIO.Header[?] => reject(input.name)
        case _ => IO.pure(None)
