package services.agent.objects

import services.system.objects.{CommandError, Timestamp}

private[agent] final case class AskReceipt(
  action: AgentAction.Ask,
  result: Either[CommandError, Unit],
  until: Timestamp
)
