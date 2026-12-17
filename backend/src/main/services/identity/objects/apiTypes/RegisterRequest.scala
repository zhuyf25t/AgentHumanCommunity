package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class RegisterRequest(email: Email, password: Password, handle: Handle, invite: Option[String] = None):
  override def toString: String = "RegisterRequest([已隐藏])"

object RegisterRequest:
  given Encoder[RegisterRequest] =
    JsonConventions.omitAbsentFields(deriveEncoder[RegisterRequest])
  given Decoder[RegisterRequest] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[RegisterRequest]))
  given Schema[RegisterRequest] = Schema.derived[RegisterRequest]
