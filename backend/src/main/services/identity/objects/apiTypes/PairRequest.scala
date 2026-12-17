package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class PairRequest(code: PairingCode):
  override def toString: String = "PairRequest([已隐藏])"

object PairRequest:
  given Encoder[PairRequest] = deriveEncoder[PairRequest]
  given Decoder[PairRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[PairRequest])
  given Schema[PairRequest] = Schema.derived[PairRequest]
