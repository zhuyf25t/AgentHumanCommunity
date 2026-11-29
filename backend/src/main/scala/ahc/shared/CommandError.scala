package ahc.shared

import ahc.shared.ApiJson.*
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.*
import io.circe.derivation.ConfiguredCodec
import sttp.model.StatusCode
import sttp.tapir.*

/** 全局唯一的错误类型（README §7.1）。每个分支对应一个前端/Agent 可以处理的情况。 */
enum CommandError derives ConfiguredCodec, Schema: // [FROZEN]
  case Unauthenticated
  case Forbidden(reason: String)
  case NotFound(what: String)
  case Invalid(field: String, reason: String)
  case OutOfRange(maxDistance: Double)
  case NotEnoughMp(required: Mp, current: Mp)
  case Cooldown(until: Timestamp)
  case Conflict(reason: String)
  case RateLimited(retryAfterMs: Long)
  case Paused(blockers: List[Blocker]) // Agent 活动闸门关闭（README §2.2）

object CommandError:
  def httpStatus(error: CommandError): StatusCode = error match // [FROZEN]
    case Unauthenticated      => StatusCode.Unauthorized        // 401
    case Forbidden(_)         => StatusCode.Forbidden           // 403
    case NotFound(_)          => StatusCode.NotFound            // 404
    case Invalid(_, _)        => StatusCode.BadRequest          // 400
    case OutOfRange(_)        => StatusCode.UnprocessableEntity // 422
    case NotEnoughMp(_, _)    => StatusCode.UnprocessableEntity // 422
    case Cooldown(_)          => StatusCode.TooManyRequests     // 429
    case Conflict(_)          => StatusCode.Conflict            // 409
    case RateLimited(_)       => StatusCode.TooManyRequests     // 429
    case Paused(_)            => StatusCode.Locked              // 423

  /** 所有端点统一的错误输出：状态码由错误分支决定，响应体是 CommandError JSON。 */
  val output: EndpointOutput[CommandError] = // [FROZEN]
    statusCode.and(jsonBody[CommandError]).map(_._2)(error => (httpStatus(error), error))
