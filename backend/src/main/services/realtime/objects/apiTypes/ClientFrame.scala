package services.realtime.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.world.objects.{WalkInput, WalkSeq, WorldRevision}
import sttp.tapir.{Schema}

enum ClientFrame:
  case Walk(revision: WorldRevision, input: WalkInput)
  case StopWalk(revision: WorldRevision, seq: WalkSeq)
  case TakeOver

object ClientFrame:
  given Encoder[ClientFrame] = ConfiguredEncoder.derived[ClientFrame]
  given Decoder[ClientFrame] = ConfiguredDecoder.derived[ClientFrame]
  given Schema[ClientFrame] = Schema.derived[ClientFrame]
