package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId, Handle}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class PlayerCard(accountId: AccountId, handle: Handle, face: CardFace)

object PlayerCard:
  given Encoder[PlayerCard] = deriveEncoder[PlayerCard]
  given Decoder[PlayerCard] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[PlayerCard])
  given Schema[PlayerCard] = Schema.derived[PlayerCard]
