package services.agent.objects

import services.chat.objects.{ConversationId}
import services.social.objects.{ChannelName, CircleId}

private[agent] enum TriageContext:
  case Chat(room: ConversationId, place: ChatPlace, line: Line)
  case Incoming(invite: InviteBrief)
  case CircleUpdate(id: CircleId, name: ChannelName,
    previous: Option[CircleStage], current: Option[CircleStage])
