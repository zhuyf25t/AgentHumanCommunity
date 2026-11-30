package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.{ConversationId, MessageBody, MessageSeq}
import ahc.shared.SharedTypes.IdempotencyKey
import io.circe.Codec
import sttp.tapir.Schema

final case class SendRequest(conversation: ConversationId, body: MessageBody, key: IdempotencyKey) // [FROZEN]
    derives Codec.AsObject, Schema

final case class ReadRequest(conversation: ConversationId, upTo: MessageSeq) derives Codec.AsObject, Schema // [FROZEN]
