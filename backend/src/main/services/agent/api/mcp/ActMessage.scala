package services.agent.api

import cats.data.EitherT
import cats.effect.{IO, Ref}
import services.agent.objects.{AgentAction, AgentView}
import services.agent.utils.{AgentRuntime, OwnerQuestions}
import services.chat.objects.ConversationId
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.social.api.SocialRuntime
import services.system.api.{APIMessage, ArtRuntime, Connection, KeyedLocks, LiveCapable, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.WorldRuntime

/** 外层只编排独立短事务。相同邀人请求在借连接前排队，重放成功总是重新取景。 */
final case class ActMessage(actor: Actor, action: AgentAction, key: Option[IdempotencyKey])(
  using runtime: AgentRuntime, world: WorldRuntime, art: ArtRuntime, social: SocialRuntime,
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
    def definitive(error: CommandError): Boolean = error match
      case CommandError.Unauthenticated | CommandError.Paused(_) | CommandError.RateLimited(_) |
          CommandError.Conflict(ConflictReason.MaintenanceRequired) => false
      case _ => true

    if actor.via != ActorKind.Agent then IO.pure(Left(CommandError.Forbidden(ForbiddenReason.AgentOnly)))
    else (action, key) match
      case (a: AgentAction.Ask, _) => ask(a)
      case (a: AgentAction.InviteTo, Some(k)) =>
        runtime.inviteLocks.hold((account, k)).use { _ =>
          for
            rejection <- Ref.of[IO, Option[CommandError]](None)
            result <- tx.run(ApplyAgentActionMessage(actor, a, key, Some(rejection)))
            recorded <- rejection.get
            reply <- recorded match
              case Some(error) if result == Left(error) && definitive(error) =>
                tx.run(RecordInviteFailureMessage(account, a, k, error)).map(_.flatMap(_ => result))
              case _ => IO.pure(result)
          yield reply
        }
      case _ => tx.run(ApplyAgentActionMessage(actor, action, None))
