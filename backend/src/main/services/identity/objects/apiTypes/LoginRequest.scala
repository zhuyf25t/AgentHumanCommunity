package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class LoginRequest(email: Email, password: Password):
  override def toString: String = "LoginRequest([已隐藏])"

object LoginRequest:
  given Encoder[LoginRequest] = deriveEncoder[LoginRequest]
  given Decoder[LoginRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[LoginRequest])
  given Schema[LoginRequest] = Schema.derived[LoginRequest]
