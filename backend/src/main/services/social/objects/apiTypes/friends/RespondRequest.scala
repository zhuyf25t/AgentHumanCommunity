package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

import services.social.objects.FriendInvitationSubject.given

final case class RespondRequest(
  from: AccountId,
  subject: FriendInvitationSubject,
  accept: Boolean
)

object RespondRequest:
  given Encoder[RespondRequest] = deriveEncoder[RespondRequest]
  given Decoder[RespondRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[RespondRequest])
  given Schema[RespondRequest] = Schema.derived[RespondRequest]
