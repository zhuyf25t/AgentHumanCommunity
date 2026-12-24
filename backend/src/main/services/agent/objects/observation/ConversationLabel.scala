package services.agent.objects

import services.system.objects.JsonConventions.given
import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{Handle}
import services.social.objects.{ChannelName}
import sttp.tapir.{Schema}

/** Agent 看到的会话标题。私聊标注对方账号，圈聊与群聊标注名称。发送消息用 ConversationId。 */
enum ConversationLabel:
  case Dm(handle: Handle)
  case InCircle(name: ChannelName)
  case InGroup(name: ChannelName)

object ConversationLabel:
  given Encoder[ConversationLabel] = ConfiguredEncoder.derived[ConversationLabel]
  given Decoder[ConversationLabel] = ConfiguredDecoder.derived[ConversationLabel]
  given Schema[ConversationLabel] = Schema.derived[ConversationLabel]
