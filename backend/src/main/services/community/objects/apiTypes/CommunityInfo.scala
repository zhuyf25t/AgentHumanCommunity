package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CommunityInfo(inviteRequired: Boolean)

object CommunityInfo:
  given Encoder[CommunityInfo] = deriveEncoder[CommunityInfo]
  given Decoder[CommunityInfo] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[CommunityInfo])
  given Schema[CommunityInfo] = Schema.derived[CommunityInfo]
