package services.agent.api

import cats.data.EitherT
import cats.effect.{IO, Ref}
import cats.syntax.all.*
import java.util.UUID
import services.agent.objects.{AgentAction, AgentView}
import services.agent.utils.{AgentExecution, AgentRuntime, InviteReplay}
import services.chat.objects.ConversationId
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.social.api.*
import services.system.api.{APIMessage, ArtRuntime, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.{CheckSocialMessage, GetWorldSightMessage, WorldRuntime}

/** 同一连接中执行动作和观察。只向外层标明首次邀人的业务拒绝，避免将取景和提交故障写入回执。 */
private[agent] final case class ApplyAgentActionMessage(
  actor: Actor, action: AgentAction, key: Option[IdempotencyKey],
  rejection: Option[Ref[IO, Option[CommandError]]] = None
)(using runtime: AgentRuntime, world: WorldRuntime, art: ArtRuntime,
  social: SocialRuntime, realtime: RealtimeRuntime, locks: KeyedLocks[ConversationId], tx: Transactions
) extends APIMessage[Either[CommandError, AgentView]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentView]] =
    val account = actor.account.id
    def look = EitherT(LookMessage(actor).plan(connection))
    def cooldown = EitherT(CheckSocialMessage(account).plan(connection))

    def invite(a: AgentAction.InviteTo): AgentExecution.Step[AgentView] =
      def fresh(k: IdempotencyKey, at: Timestamp): AgentExecution.Step[AgentView] =
        val perform = cooldown.flatMap(_ => AgentExecution.invite(connection, actor, a, k))
        for
          _ <- EitherT(perform.value.flatTap {
            case Left(error) => rejection.traverse_(_.set(Some(error)))
            case Right(()) => IO.unit
          })
          view <- look
          _ <- key match
            case None => EitherT.rightT[IO, CommandError](())
            case Some(_) => EitherT.liftF[IO, CommandError, Unit](
              InviteReplay.save(connection, account, a, k, Right(()), at).flatMap {
                case true => IO.unit
                case false => IO.raiseError(new IllegalStateException("Conflicting AgentAct receipt"))
              })
        yield view
      EitherT.liftF[IO, CommandError, Timestamp](IO.realTimeInstant.map(Timestamp.fromInstant)).flatMap { at =>
        key match
          case None =>
            EitherT.liftF[IO, CommandError, IdempotencyKey](IO(IdempotencyKey.fromGenerated(UUID.randomUUID())))
              .flatMap(fresh(_, at))
          case Some(k) =>
            EitherT.liftF[IO, CommandError, Option[Either[CommandError, Unit]]](
              InviteReplay.read(connection, account, a, k, at)).flatMap {
                case None => fresh(k, at)
                case Some(Left(error)) => EitherT.leftT(error)
                case Some(Right(())) => look
              }
      }

    def execute: AgentExecution.Step[AgentView] = action match
      case a: AgentAction.InviteTo => invite(a)
      case a: AgentAction.Say =>
        cooldown.flatMap(_ => AgentExecution.say(connection, actor, a)).flatMap(_ => look)
      case AgentAction.Read(room) => AgentExecution.read(connection, actor, room).flatMap(_ => look)
      case AgentAction.Greet(handle, retry, opening) =>
        for
          _ <- cooldown
          sight <- EitherT(GetWorldSightMessage(account).plan(connection))
          peer <- AgentExecution.visible(connection, sight, handle)
          _ <- EitherT(AcquaintMessage(actor, peer, retry, opening).plan(connection))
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
      _ <- EitherT(art.pinCards(connection))
      gate <- EitherT(GateMessage(account).plan(connection))
      _ <- EitherT.cond[IO](gate.blockers.isEmpty, (), CommandError.Paused(gate.blockers): CommandError)
      view <- execute
    yield view).value
