package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId, ActorKind}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum Author:
  case Player(id: AccountId, via: ActorKind)
  case System

object Author:
  given Encoder[Author] = ConfiguredEncoder.derived[Author]
  given Decoder[Author] = ConfiguredDecoder.derived[Author]
  given Schema[Author] = Schema.derived[Author]
