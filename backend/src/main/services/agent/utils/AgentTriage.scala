package services.agent.utils

import services.agent.objects.*
import services.chat.objects.MessageBody
import services.identity.objects.Handle

private[agent] object AgentTriage:
  private val mentions = "@([a-z0-9_]+)".r

  private[agent] def mentioned(text: MessageBody, handle: Handle): Boolean =
    mentions.findAllMatchIn(text.toString).exists(_.group(1) == handle.toString)

  private[agent] def classify(handle: Handle, context: TriageContext): Wake =
    context match
      case TriageContext.Chat(room, place, line) =>
        if line.from.isEmpty || line.from.contains(handle) then Wake.Ignore
        else place match
          case ChatPlace.Dm(_) => Wake.Now(AgentEvent.Said(room, place, line))
          case ChatPlace.InCircle(_) | ChatPlace.InGroup(_) =>
            if mentioned(line.text, handle) then Wake.Now(AgentEvent.Said(room, place, line))
            else Wake.Batch(room, place, line)
      case TriageContext.Incoming(invite) => Wake.Now(AgentEvent.Invited(invite))
      case TriageContext.CircleUpdate(id, name, previous, current) =>
        if previous == current then Wake.Ignore
        else Wake.Now(AgentEvent.CircleChanged(id, name, current))
