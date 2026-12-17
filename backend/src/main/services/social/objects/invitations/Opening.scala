package services.social.objects

import services.chat.objects.{MessageBody}
import services.identity.objects.{Actor}
import services.system.objects.{IdempotencyKey, Timestamp}

private[social] final case class Opening(
  sender: Actor,
  body: MessageBody,
  key: IdempotencyKey,
  until: Timestamp
)
