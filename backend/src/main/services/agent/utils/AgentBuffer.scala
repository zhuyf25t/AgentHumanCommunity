package services.agent.utils

import services.agent.objects.*
import services.chat.objects.{ConversationId, MessageSeq}
import services.identity.objects.Handle
import services.system.objects.{JsonConventions, Timestamp}
import services.world.objects.AvatarRevision

private[agent] object AgentBuffer:
  private[agent] def next(cursor: Long): Long =
    if cursor >= JsonConventions.maxSafeInteger then
      throw new IllegalStateException("Agent cursor exhausted")
    cursor + 1L

  private[agent] def append(
    buffer: EventBuffer, event: AgentEvent, at: Timestamp
  ): EventBuffer =
    val seq = next(buffer.cursor)
    val recent = buffer.recent :+ EventEnvelope(seq, at, event)
    buffer.copy(cursor = seq, recent = recent.takeRight(AgentDigest.windowLimit))

  private[agent] def after(
    mail: AgentMailbox, cursor: Long
  ): (Long, Boolean, List[EventEnvelope]) =
    val b = mail.buffer
    val ahead = cursor > b.cursor
    val gap = ahead || cursor < mail.lostThrough || b.recent.headOption.exists(_.seq - 1L > cursor)
    (b.cursor, gap, b.recent.iterator.filter(e => ahead || e.seq > cursor).toList)

  private[agent] def lost(mail: AgentMailbox): AgentMailbox =
    val seq = next(mail.buffer.cursor)
    mail.copy(buffer = mail.buffer.copy(cursor = seq), lostThrough = seq)

  private[agent] def sight(
    buffer: EventBuffer, sightSince: AvatarRevision,
    visible: Set[Handle], at: Timestamp
  ): EventBuffer =
    val base = if buffer.sightSince.contains(sightSince) then buffer
      else buffer.copy(sightSince = Some(sightSince), visible = Set.empty, lastSight = Map.empty)
    val suppressed = base.lastSight.filter((_, time) => at.isBefore(time.plusSeconds(10L)))
    val changes = (visible diff base.visible) ++ (base.visible diff visible)
    val initial = base.copy(visible = visible, lastSight = suppressed)
    changes.toList.sorted.foldLeft(initial) { (b, peer) =>
      if suppressed.contains(peer) then b
      else
        val event = if visible.contains(peer) then AgentEvent.Approached(peer) else AgentEvent.Left(peer)
        append(b.copy(lastSight = b.lastSight.updated(peer, at)), event, at)
    }

  private[agent] def rooms(events: List[EventEnvelope]): Set[ConversationId] =
    events.iterator.flatMap(_.event match
      case AgentEvent.Said(id, _, _)         => Some(id)
      case _                                 => None
    ).toSet

  private[agent] def visible(
    digest: AgentDigest, readable: Set[ConversationId],
    cleared: Map[ConversationId, MessageSeq]
  ): AgentDigest =
    def keep(id: ConversationId, line: Line): Boolean =
      readable.contains(id) && summon[Ordering[MessageSeq]].gt(
        line.seq, cleared.getOrElse(id, MessageSeq.zero))

    val events = digest.events.filter { env =>
      env.event match
        case AgentEvent.Said(id, _, line) => keep(id, line)
        case _ => true
    }
    val chats = digest.view.chats.filter { brief =>
      readable.contains(brief.conversation) && brief.lines.nonEmpty &&
        brief.lines.forall(keep(brief.conversation, _))
    }
    digest.copy(events = events, view = digest.view.copy(chats = chats))
