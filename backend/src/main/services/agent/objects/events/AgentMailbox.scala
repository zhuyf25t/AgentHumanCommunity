package services.agent.objects


private[agent] final case class AgentMailbox(
  buffer: EventBuffer,
  gateEpoch: Long,
  lostThrough: Long,
  waiting: Boolean,
  inbox: AgentInbox
)
