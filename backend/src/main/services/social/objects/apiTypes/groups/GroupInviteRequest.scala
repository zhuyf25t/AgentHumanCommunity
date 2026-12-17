package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class GroupInviteRequest(group: GroupId, to: AccountId)

object GroupInviteRequest:
  given Encoder[GroupInviteRequest] = deriveEncoder[GroupInviteRequest]
  given Decoder[GroupInviteRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[GroupInviteRequest])
  given Schema[GroupInviteRequest] = Schema.derived[GroupInviteRequest]
