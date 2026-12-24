package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId, Handle}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.Schema

final case class GlobalLine(
  id: GlobalLineId,
  from: AccountId,
  handle: Handle,
  text: GlobalText,
  at: Timestamp
)

object GlobalLine:
  given Encoder[GlobalLine] = deriveEncoder[GlobalLine]
  given Decoder[GlobalLine] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[GlobalLine])
  given Schema[GlobalLine] = Schema.derived[GlobalLine]
