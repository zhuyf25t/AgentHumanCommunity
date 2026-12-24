package services.realtime.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.world.objects.{WalkInput, WalkSeq, AvatarRevision}
import sttp.tapir.{Schema}

enum ClientFrame:
  case Walk(revision: AvatarRevision, input: WalkInput)
  case StopWalk(revision: AvatarRevision, seq: WalkSeq)
  case TakeOver

object ClientFrame:
  given Encoder[ClientFrame] = ConfiguredEncoder.derived[ClientFrame]
  given Decoder[ClientFrame] = ConfiguredDecoder.derived[ClientFrame]
  given Schema[ClientFrame] = Schema.derived[ClientFrame]
