package services.agent.objects

import services.system.objects.{IdempotencyKey}

private[agent] final case class AgentInbox(
  pending: Vector[OwnerAsk],
  receipts: Map[IdempotencyKey, AskReceipt]
)
