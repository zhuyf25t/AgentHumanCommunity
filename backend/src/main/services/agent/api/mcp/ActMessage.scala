package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import services.agent.objects.{AgentAction, AgentView}
import services.agent.utils.{AgentRuntime, OwnerQuestions}
import services.chat.objects.ConversationId
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable, Transactions}
import services.system.objects.{CommandError, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.WorldRuntime

/** 询问主人使用独立收件箱，其余动作在一个事务中执行。 */
final case class ActMessage(actor: Actor, action: AgentAction, key: Option[IdempotencyKey])(
  using runtime: AgentRuntime, world: WorldRuntime,
  realtime: RealtimeRuntime, locks: KeyedLocks[ConversationId], tx: Transactions
) extends APIMessage[Either[CommandError, AgentView]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, AgentView]] =
    val account = actor.account.id
    def gate = EitherT(tx.run(GateMessage(account, settleOnRead = true))).subflatMap(g =>
      Either.cond(g.blockers.isEmpty, (), CommandError.Paused(g.blockers): CommandError))
    def ask(a: AgentAction.Ask): IO[Either[CommandError, AgentView]] =
      (for
        _ <- gate
        box <- EitherT.liftF(runtime.mailbox(account))
        inbox <- EitherT.liftF(box.get.map(_.inbox))
        at <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
        replay = OwnerQuestions.replay(inbox, a, key, at)
        validation = replay.getOrElse(OwnerQuestions.validate(a))
        _ <- validation match
          case Left(_) if replay.isEmpty => EitherT(OwnerQuestions.post(account, a, key, validation))
          case other => EitherT.fromEither[IO](other)
        view <- EitherT(tx.run(LookMessage(actor)))
        _ <- gate
        _ <- if replay.isDefined then EitherT.rightT[IO, CommandError](())
             else EitherT(OwnerQuestions.post(account, a, key, Right(())))
      yield view).value
    if actor.via != ActorKind.Agent then IO.pure(Left(CommandError.Forbidden(ForbiddenReason.AgentOnly)))
    else action match
      case a: AgentAction.Ask => ask(a)
      case _ => tx.run(ApplyAgentActionMessage(actor, action))
