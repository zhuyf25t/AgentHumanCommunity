package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class SaveAsGroupRequest(circle: CircleId, name: ChannelName)

object SaveAsGroupRequest:
  given Encoder[SaveAsGroupRequest] = deriveEncoder[SaveAsGroupRequest]
  given Decoder[SaveAsGroupRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[SaveAsGroupRequest])
  given Schema[SaveAsGroupRequest] = Schema.derived[SaveAsGroupRequest]
