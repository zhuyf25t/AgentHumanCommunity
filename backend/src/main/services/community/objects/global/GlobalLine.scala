package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId, Handle}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema, Validator}

final case class GlobalLine(
  epoch: GlobalEpoch,
  seq: Long,
  from: AccountId,
  handle: Handle,
  text: GlobalText,
  at: Timestamp
)

object GlobalLine:
  private[community] val firstSeq = 1L
  private[services] def checked(v: GlobalLine): Either[String, GlobalLine] =
    Either.cond(v.seq >= firstSeq && v.seq <= JsonConventions.maxSafeInteger,
      v, "Invalid global sequence")

  given Encoder[GlobalLine] =
    JsonConventions.checkedEncoder(deriveEncoder[GlobalLine], checked)
  given Decoder[GlobalLine] =
    given Decoder[Long] = JsonConventions.safeLong(firstSeq)
    JsonConventions.closedRecord(ConfiguredDecoder.derived[GlobalLine]).emap(checked)
  given Schema[GlobalLine] = Schema.derived[GlobalLine].modify(_.seq)(
    _.validate(Validator.min(firstSeq)).validate(Validator.max(JsonConventions.maxSafeInteger)))
