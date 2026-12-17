package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Friendship(
  other: AccountId,
  conversation: ConversationId,
  tier: FriendTier,
  progress: Option[PromoteProgress]
)

object Friendship:
  given Encoder[Friendship] =
    JsonConventions.omitAbsentFields(deriveEncoder[Friendship])
  given Decoder[Friendship] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[Friendship]))
  given Schema[Friendship] = Schema.derived[Friendship]
