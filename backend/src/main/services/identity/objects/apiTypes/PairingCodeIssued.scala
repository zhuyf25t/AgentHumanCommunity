package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class PairingCodeIssued(code: PairingCode, expiresAt: Timestamp):
  override def toString: String = "PairingCodeIssued([已隐藏])"

object PairingCodeIssued:
  given Encoder[PairingCodeIssued] = deriveEncoder[PairingCodeIssued]
  given Decoder[PairingCodeIssued] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[PairingCodeIssued])
  given Schema[PairingCodeIssued] = Schema.derived[PairingCodeIssued]
