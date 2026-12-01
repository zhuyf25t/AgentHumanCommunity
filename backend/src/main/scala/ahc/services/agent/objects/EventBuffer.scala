package ahc.services.agent.objects

import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.IdentityTypes.Handle
import ahc.services.world.objects.ShortRef
import ahc.shared.SharedTypes.Timestamp

/** A batch can be received in one read after the worker has been busy. Retain the latest 20 lines. */
private[agent] final case class PendingLines(ref: ShortRef, place: ChatPlace, first: Timestamp, count: Int, lines: Vector[Line]):
  def add(more: List[Line]): PendingLines =
    copy(count = count + more.size, lines = (lines ++ more).takeRight(20))
  def event: AgentEvent = AgentEvent.Digest(ref, place, lines.toList, count - lines.size)

private[agent] final case class EventBuffer(
    cursor: Long = 0L,
    recent: Vector[EventEnvelope] = Vector.empty,
    batches: Map[ConversationId, PendingLines] = Map.empty,
    visible: Set[Handle] = Set.empty,
    lastSight: Map[Handle, Timestamp] = Map.empty
):
  def append(event: AgentEvent, at: Timestamp): EventBuffer =
    val next = cursor + 1
    copy(cursor = next, recent = (recent :+ EventEnvelope(next, at, event)).takeRight(200))

  def after(seq: Long): (Boolean, List[EventEnvelope]) =
    (recent.headOption.exists(_.seq - 1 > seq), recent.iterator.filter(_.seq > seq).toList)

  def batch(id: ConversationId, ref: ShortRef, place: ChatPlace, lines: List[Line], at: Timestamp): EventBuffer =
    if lines.isEmpty then this
    else
      val state = flush(at)
      val current = state.batches.getOrElse(id, PendingLines(ref, place, at, 0, Vector.empty)).add(lines)
      if current.count >= 8 then state.copy(batches = state.batches - id).append(current.event, at)
      else state.copy(batches = state.batches.updated(id, current))

  def flush(at: Timestamp): EventBuffer =
    val due = batches.iterator.filterNot { case (_, b) => at.isBefore(b.first.plusSeconds(180)) }
      .toList.sortBy { case (id, b) => (b.first, id.value) }
    due.foldLeft(this) { case (state, (id, batch)) =>
      state.copy(batches = state.batches - id).append(batch.event, at)
    }

  def sight(current: Set[Handle], at: Timestamp): EventBuffer =
    val retained = lastSight.filter { case (_, when) => at.isBefore(when.plusSeconds(10)) }
    val changes = (current.diff(visible) ++ visible.diff(current)).toList.sortBy(_.value)
    changes.foldLeft(copy(visible = current, lastSight = retained)) { (state, h) =>
      if retained.contains(h) then state
      else
        val e = if current(h) then AgentEvent.Approached(h) else AgentEvent.Left(h)
        state.copy(lastSight = state.lastSight.updated(h, at)).append(e, at)
    }
