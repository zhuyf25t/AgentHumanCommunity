package services.agent.api

import cats.effect.IO
import cats.syntax.all.*
import services.agent.utils.{AgentRuntime, OwnerQuestions}
import services.realtime.api.RealtimeRuntime
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, Timestamp}

/** 仅清理到期的主人提问和回执。 */
final case class SweepAgentMessage(at: Timestamp)(
  using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    runtime.boxes.get.flatMap(_.toList.traverse_ { case (account, ref) =>
      ref.get.flatMap { box =>
        val stale = box.inbox.pending.exists(q => !at.isBefore(q.expiresAt)) ||
          box.inbox.receipts.values.exists(r => !at.isBefore(r.until))
        OwnerQuestions.sweep(account, at).whenA(stale)
      }
    }).as(Right(()))
