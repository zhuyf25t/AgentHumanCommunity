package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.social.objects.{CircleId, GroupId}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum ConversationKind:
  case Direct
  case InCircle(circle: CircleId)
  case InGroup(group: GroupId)

object ConversationKind:
  given Encoder[ConversationKind] = ConfiguredEncoder.derived[ConversationKind]
  given Decoder[ConversationKind] = ConfiguredDecoder.derived[ConversationKind]
  given Schema[ConversationKind] = Schema.derived[ConversationKind]
