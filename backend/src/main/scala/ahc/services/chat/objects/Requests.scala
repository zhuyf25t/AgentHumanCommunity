package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.{ConversationId, MessageBody, MessageSeq}
import ahc.shared.SharedTypes.IdempotencyKey
import io.circe.Codec
import sttp.tapir.Schema

final case class SendRequest(conversation: ConversationId, body: MessageBody, key: IdempotencyKey) // [FROZEN]
    derives Codec.AsObject, Schema

final case class ReadRequest(conversation: ConversationId, upTo: MessageSeq) derives Codec.AsObject, Schema // [FROZEN]

/** 清空聊天记录：upTo 是本人看到的最后一条，之后到达的消息不受影响。 */
final case class ClearRequest(conversation: ConversationId, upTo: MessageSeq) derives Codec.AsObject, Schema

final case class ClearResult(conversation: ConversationId, clearedTo: MessageSeq) derives Codec.AsObject, Schema
