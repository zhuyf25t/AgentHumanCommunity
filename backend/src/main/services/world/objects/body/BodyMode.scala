package services.world.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{Handle}
import services.social.objects.{CircleId}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum BodyMode:
  case Idle, Wander, SeekCrowd
  case Follow(handle: Handle)
  case Stay(circle: CircleId)
  case GoTo(target: Tile)

object BodyMode:
  given Encoder[BodyMode] = ConfiguredEncoder.derived[BodyMode]
  given Decoder[BodyMode] = ConfiguredDecoder.derived[BodyMode]
  given Schema[BodyMode] = Schema.derived[BodyMode]
