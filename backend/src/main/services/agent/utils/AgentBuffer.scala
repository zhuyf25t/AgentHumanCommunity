package services.agent.utils

import services.agent.objects.*
import services.chat.objects.{ConversationId, MessageSeq}
import services.identity.objects.Handle
import services.system.objects.{JsonConventions, Timestamp}
import services.world.objects.WorldRevision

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
    mail: AgentMailbox, cursor: Long, reset: Boolean
  ): (Long, Boolean, List[EventEnvelope]) =
    val b = mail.buffer
    val restore = reset || cursor > b.cursor
    val gap = restore || cursor < mail.lostThrough || b.recent.headOption.exists(_.seq - 1L > cursor)
    (b.cursor, gap, b.recent.iterator.filter(e => restore || e.seq > cursor).toList)

  private[agent] def lost(mail: AgentMailbox): AgentMailbox =
    val seq = next(mail.buffer.cursor)
    mail.copy(buffer = mail.buffer.copy(cursor = seq), lostThrough = seq)

  private[agent] def batch(
    buffer: EventBuffer, conversation: ConversationId,
    place: ChatPlace, lines: List[Line], at: Timestamp
  ): EventBuffer =
    if lines.isEmpty then buffer
    else
      val ready = flush(buffer, at)
      val old = ready.batches.getOrElse(conversation, PendingLines(place, at, 0, Vector.empty))
      val batch = old.copy(count = Math.addExact(old.count, lines.size),
        lines = (old.lines ++ lines).takeRight(AgentEvent.digestLineLimit))
      if batch.count >= 8 then release(ready, conversation, batch, at)
      else ready.copy(batches = ready.batches.updated(conversation, batch))

  private[agent] def release(
    buffer: EventBuffer, room: ConversationId, batch: PendingLines, at: Timestamp
  ): EventBuffer =
    val digest = AgentEvent.Digest(room, batch.place, batch.lines.toList, batch.count - batch.lines.size)
    append(buffer.copy(batches = buffer.batches.removed(room)), digest, at)

  private[agent] def flush(buffer: EventBuffer, at: Timestamp): EventBuffer =
    buffer.batches.iterator.filterNot(entry => at.isBefore(entry._2.first.plusSeconds(60L)))
      .toList.sortBy((id, b) => (b.first, id.toString))
      .foldLeft(buffer) { case (current, (id, pending)) => release(current, id, pending, at) }

  private[agent] def sight(
    buffer: EventBuffer, sightSince: WorldRevision,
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
      case AgentEvent.Digest(id, _, _, _)    => Some(id)
      case _                                 => None
    ).toSet

  private[agent] def visible(
    digest: AgentDigest, readable: Set[ConversationId],
    cleared: Map[ConversationId, MessageSeq]
  ): AgentDigest =
    def keep(id: ConversationId, line: Line): Boolean =
      readable.contains(id) && summon[Ordering[MessageSeq]].gt(
        line.seq, cleared.getOrElse(id, MessageSeq.zero))

    val events = digest.events.flatMap { env =>
      env.event match
        case AgentEvent.Said(id, _, line) =>
          Option.when(keep(id, line))(env)
        case AgentEvent.Digest(id, place, lines, skipped) =>
          val xs = lines.filter(keep(id, _))
          // 未保留的行无法逐条校验。只在没有个人清空边界时沿用原计数。
          val safeSkipped = if cleared.contains(id) then 0 else skipped
          Option.when(xs.nonEmpty)(env.copy(event =
            AgentEvent.Digest(id, place, xs, safeSkipped)))
        case _ => Some(env)
    }
    val chats = digest.view.chats.filter { brief =>
      readable.contains(brief.conversation) && brief.lines.nonEmpty &&
        brief.lines.forall(keep(brief.conversation, _))
    }
    digest.copy(events = events, view = digest.view.copy(chats = chats))
