package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Actor(account: Account, via: ActorKind)

object Actor:
  given Encoder[Actor] = deriveEncoder[Actor]
  given Decoder[Actor] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Actor])
  given Schema[Actor] = Schema.derived[Actor]
