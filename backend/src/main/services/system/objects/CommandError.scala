package services.system.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.world.objects.{Blocker, Mp}
import sttp.tapir.{Schema, Validator}

enum CommandError:
  case Unauthenticated
  case Forbidden(reason: ForbiddenReason)
  case NotFound(what: String)
  case Invalid(field: String, reason: String)
  case OutOfRange(maxDistance: Double)
  case NotEnoughMp(required: Mp, current: Mp)
  case Cooldown(until: Timestamp)
  case Conflict(reason: ConflictReason)
  case RateLimited(retryAfterMs: Long)
  case Paused(blockers: List[Blocker])

object CommandError:
  private def checked(e: CommandError): Either[String, CommandError] =
    e match
      case RateLimited(ms) if ms < 1L || ms > 9007199254740991L =>
        Left("Invalid retryAfterMs")
      case OutOfRange(d) if !d.isFinite || d < 0.0 =>
        Left("Invalid maxDistance")
      case Paused(xs) if xs.isEmpty || !Blocker.canonical(xs) =>
        Left("Invalid pause reasons")
      case _ => Right(e)

  private val encode = ConfiguredEncoder.derived[CommandError]
  given Encoder[CommandError] = Encoder.instance(e =>
    checked(e).fold(msg => throw new IllegalArgumentException(msg), encode.apply))
  given Decoder[CommandError] =
    given Decoder[Double] = JsonConventions.strictDouble
    given Decoder[Long] = JsonConventions.safeLong(1L)
    ConfiguredDecoder.derived[CommandError].emap(checked)

  private given Schema[RateLimited] =
    Schema.derived[RateLimited].modify(_.retryAfterMs)(
      _.validate(Validator.min(1L)).validate(Validator.max(9007199254740991L)))
  private given Schema[OutOfRange] =
    Schema.derived[OutOfRange].modify(_.maxDistance)(
      _.validate(Validator.min(0.0)).validate(Validator.max(Double.MaxValue)))
  private given Schema[Paused] =
    Schema.derived[Paused].modify(_.blockers)(_.validate(Validator.minSize(1))
      .validate(Validator.maxSize(Blocker.ordered.size)))
  given Schema[CommandError] = Schema.derived[CommandError]
