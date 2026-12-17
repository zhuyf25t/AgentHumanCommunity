package services.agent.api

import cats.effect.IO
import services.agent.objects.OwnerAsk
import services.agent.utils.{AgentRuntime, OwnerQuestions}
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.system.api.{Connection, LiveCapable, NoRequestMessage, Transactions}
import services.system.objects.{CommandError, ForbiddenReason}

/** 主人从本人信箱恢复尚未过期的请示，保留同一毫秒内的插入顺序。 */
final case class GetAsksMessage(actor: Actor)(
  using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
) extends NoRequestMessage[Either[CommandError, List[OwnerAsk]]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, List[OwnerAsk]]] =
    if actor.via != ActorKind.Human then
      IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    else OwnerQuestions.pending(actor.account.id).flatMap { pending =>
      if pending.size > OwnerAsk.pendingLimit then
        IO.raiseError(new IllegalStateException("Too many pending owner questions"))
      else IO.pure(Right(pending))
    }
