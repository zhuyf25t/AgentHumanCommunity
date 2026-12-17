package services.agent.api

import cats.effect.IO
import cats.syntax.all.*
import services.agent.utils.{AgentBuffer, AgentRuntime, OwnerQuestions}
import services.realtime.api.RealtimeRuntime
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, Timestamp}

/** 仅在命中截止时间的信箱上原子重读，防止覆盖扫描期间抵达的新消息。 */
final case class SweepAgentMessage(at: Timestamp)(
  using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    runtime.boxes.get.flatMap(_.toList.traverse_ { case (account, ref) =>
      ref.get.flatMap { box =>
        val due = box.buffer.batches.values.exists(b => !at.isBefore(b.first.plusSeconds(60L)))
        val stale = box.inbox.pending.exists(q => !at.isBefore(q.expiresAt)) ||
          box.inbox.receipts.values.exists(r => !at.isBefore(r.until))
        ref.update(b => b.copy(buffer = AgentBuffer.flush(b.buffer, at))).whenA(due) *>
          OwnerQuestions.sweep(account, at).whenA(stale)
      }
    }).as(Right(()))
