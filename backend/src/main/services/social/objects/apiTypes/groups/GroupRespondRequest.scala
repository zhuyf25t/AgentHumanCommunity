package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class GroupRespondRequest(group: GroupId, accept: Boolean)

object GroupRespondRequest:
  given Encoder[GroupRespondRequest] = deriveEncoder[GroupRespondRequest]
  given Decoder[GroupRespondRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[GroupRespondRequest])
  given Schema[GroupRespondRequest] = Schema.derived[GroupRespondRequest]
