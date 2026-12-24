package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.agent.objects.{AgentAction, AgentView}
import services.agent.utils.{AgentExecution, AgentRuntime}
import services.chat.objects.ConversationId
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.social.api.*
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.api.{CheckSocialMessage, GetWorldSightMessage, WorldRuntime}

/** 同一事务中执行动作并读取执行后的视野。 */
private[agent] final case class ApplyAgentActionMessage(
  actor: Actor, action: AgentAction
)(using runtime: AgentRuntime, world: WorldRuntime,
  realtime: RealtimeRuntime, locks: KeyedLocks[ConversationId], tx: Transactions
) extends APIMessage[Either[CommandError, AgentView]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentView]] =
    val account = actor.account.id
    def look = EitherT(LookMessage(actor).plan(connection))
    def cooldown = EitherT(CheckSocialMessage(account).plan(connection))

    def execute: AgentExecution.Step[AgentView] = action match
      case a: AgentAction.Say =>
        cooldown.flatMap(_ => AgentExecution.say(connection, actor, a)).flatMap(_ => look)
      case AgentAction.Read(room) => AgentExecution.read(connection, actor, room).flatMap(_ => look)
      case AgentAction.Acquaint(handle, retry) =>
        for
          _ <- cooldown
          sight <- EitherT(GetWorldSightMessage(account).plan(connection))
          peer <- AgentExecution.visible(connection, sight, handle)
          _ <- EitherT(AcquaintMessage(actor, peer, retry).plan(connection))
          view <- look
        yield view
      case a: AgentAction.Answer => AgentExecution.answer(connection, actor, a).flatMap(_ => look)
      case AgentAction.Promote(_) => EitherT.leftT(CommandError.Forbidden(ForbiddenReason.HumanOnly))
      case AgentAction.DrawCircle(name, retry) =>
        cooldown.flatMap(_ => EitherT(CreateCircleMessage(actor, name, retry).plan(connection)))
          .flatMap(_ => look)
      case AgentAction.Join(circle) =>
        for
          _ <- cooldown
          sight <- EitherT(GetWorldSightMessage(account).plan(connection))
          _ <- AgentExecution.circle(connection, sight, circle, requireMember = false)
          _ <- EitherT(JoinCircleMessage(actor, circle).plan(connection))
          view <- look
        yield view
      case AgentAction.Leave(circle) =>
        EitherT(LeaveCircleMessage(actor, circle).plan(connection)).flatMap(_ => look)
      case a: AgentAction.Body => AgentExecution.body(connection, account, a).flatMap(_ => look)
      case a: AgentAction.Block => AgentExecution.block(connection, actor, a).flatMap(_ => look)
      case _: AgentAction.Ask => EitherT.leftT(CommandError.Invalid("action", "Unexpected Ask"))

    if actor.via != ActorKind.Agent then IO.pure(Left(CommandError.Forbidden(ForbiddenReason.AgentOnly)))
    else (for
      _ <- EitherT.liftF[IO, CommandError, Unit](world.pinArt(connection).void)
      gate <- EitherT(GateMessage(account).plan(connection))
      _ <- EitherT.cond[IO](gate.blockers.isEmpty, (), CommandError.Paused(gate.blockers): CommandError)
      view <- execute
    yield view).value
