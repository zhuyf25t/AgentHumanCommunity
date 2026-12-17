package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Account(id: AccountId, email: Email, handle: Handle)

object Account:
  given Encoder[Account] = deriveEncoder[Account]
  given Decoder[Account] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Account])
  given Schema[Account] = Schema.derived[Account]
