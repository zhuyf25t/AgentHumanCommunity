package services.realtime.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.agent.objects.{AskId, OwnerAsk}
import services.chat.objects.{ChatEvent}
import services.social.objects.{SocialEvent}
import services.system.objects.JsonConventions.given
import services.world.objects.{WorldEvent}
import sttp.tapir.{Schema}

enum Event:
  case World(event: WorldEvent)
  case Social(event: SocialEvent)
  case Chat(event: ChatEvent)
  case AskPosted(ask: OwnerAsk)
  case AskClosed(id: AskId)

object Event:
  given Encoder[Event] = ConfiguredEncoder.derived[Event]
  given Decoder[Event] = ConfiguredDecoder.derived[Event]
  given Schema[Event] = Schema.derived[Event]
