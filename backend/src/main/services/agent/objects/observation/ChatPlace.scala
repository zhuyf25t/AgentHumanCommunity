package services.agent.objects

import services.system.objects.JsonConventions.given
import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{Handle}
import services.social.objects.{ChannelName}
import sttp.tapir.{Schema}

enum ChatPlace:
  case Dm(handle: Handle)
  case InCircle(name: ChannelName)
  case InGroup(name: ChannelName)

object ChatPlace:
  given Encoder[ChatPlace] = ConfiguredEncoder.derived[ChatPlace]
  given Decoder[ChatPlace] = ConfiguredDecoder.derived[ChatPlace]
  given Schema[ChatPlace] = Schema.derived[ChatPlace]
