package services.social.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.{Timestamp}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum FriendTier:
  case Temporary(expiresAt: Timestamp)
  case Permanent

object FriendTier:
  given Encoder[FriendTier] = ConfiguredEncoder.derived[FriendTier]
  given Decoder[FriendTier] = ConfiguredDecoder.derived[FriendTier]
  given Schema[FriendTier] = Schema.derived[FriendTier]
