package services.social.objects

import services.identity.objects.{AccountId, ActorKind}

private[social] final case class PendingArrival(
  recipient: AccountId,
  sender: AccountId,
  acceptedBy: ActorKind
)
