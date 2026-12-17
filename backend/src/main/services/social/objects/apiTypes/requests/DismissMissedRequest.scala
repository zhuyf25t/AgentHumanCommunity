package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class DismissMissedRequest(from: AccountId, subject: InvitationSubject)

object DismissMissedRequest:
  given Encoder[DismissMissedRequest] = deriveEncoder[DismissMissedRequest]
  given Decoder[DismissMissedRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[DismissMissedRequest])
  given Schema[DismissMissedRequest] = Schema.derived[DismissMissedRequest]
