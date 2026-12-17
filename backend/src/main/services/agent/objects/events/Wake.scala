package services.agent.objects

import services.chat.objects.{ConversationId}

private[agent] enum Wake:
  case Now(event: AgentEvent)
  case Batch(room: ConversationId, place: ChatPlace, line: Line)
  case Ignore
