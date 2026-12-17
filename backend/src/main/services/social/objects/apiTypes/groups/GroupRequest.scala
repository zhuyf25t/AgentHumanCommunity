package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class GroupRequest(group: GroupId)

object GroupRequest:
  given Encoder[GroupRequest] = deriveEncoder[GroupRequest]
  given Decoder[GroupRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[GroupRequest])
  given Schema[GroupRequest] = Schema.derived[GroupRequest]
