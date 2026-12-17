package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{GameRules}
import sttp.tapir.{Schema, Validator}

final case class Requests(
  pending: List[Invitation],
  missed: List[MissedRequest],
  queued: Int
)

object Requests:
  private[services] def checked(v: Requests): Either[String, Requests] =
    Either.cond(
      v.queued >= 0 && Invitation.validDelivered(v.pending) &&
      v.pending.headOption.forall(first => v.pending.forall(_.to == first.to)),
      v, "Invalid Requests")

  private[social] def forDelivery(
    v: Requests, recipient: AccountId, rules: GameRules
  ): Either[String, Requests] =
    checked(v).flatMap { value =>
      Either.cond(
        value.pending.sizeIs <= rules.pendingRequestCap &&
        value.pending.forall(_.to == recipient) &&
        value.missed.forall(_.invitation.to == recipient),
        value, "Invalid request inbox")
    }

  given Encoder[Requests] =
    JsonConventions.checkedEncoder(deriveEncoder[Requests], checked)
  given Decoder[Requests] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Requests]).emap(checked)
  given Schema[Requests] =
    Schema.derived[Requests]
      .modify(_.queued)(_.validate(Validator.min(0)))
