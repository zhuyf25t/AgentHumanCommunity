package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema, Validator}

final case class MoveTicket(steps: Int, arriveAt: Timestamp)

object MoveTicket:
  private[services] def checked(v: MoveTicket): Either[String, MoveTicket] =
    Either.cond(
      v.steps >= 0,
      v, "Invalid MoveTicket")

  given Encoder[MoveTicket] =
    JsonConventions.checkedEncoder(deriveEncoder[MoveTicket], checked)
  given Decoder[MoveTicket] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[MoveTicket]).emap(checked)
  given Schema[MoveTicket] =
    Schema.derived[MoveTicket]
      .modify(_.steps)(_.validate(Validator.min(0)))
