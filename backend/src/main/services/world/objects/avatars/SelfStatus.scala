package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class SelfStatus(
  avatar: AvatarView,
  mp: Mp,
  socialCooldownUntil: Option[Timestamp],
  route: Option[Route]
)

object SelfStatus:
  given Encoder[SelfStatus] =
    JsonConventions.omitAbsentFields(deriveEncoder[SelfStatus])
  given Decoder[SelfStatus] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[SelfStatus]))
  given Schema[SelfStatus] = Schema.derived[SelfStatus]
