package services.agent.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.agent.objects.{AgentAction, AgentTarget}
import services.chat.objects.{AccessMode, ConversationId}
import services.chat.api.{MarkReadMessage, SendMessage}
import services.chat.tables.MessageTable
import services.identity.objects.{AccountId, Actor, Handle}
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.social.api.*
import services.social.objects.{CircleId, InvitationSubject}
import services.social.tables.CircleTable
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.{GetAvatarsMessage, GetWorldSightMessage, SetBodyMessage, WorldRuntime}
import services.world.objects.{BodyMode, BodyState, WorldSight}

private[agent] object AgentExecution:
  private[agent] type Step[A] = EitherT[IO, CommandError, A]

  private[agent] def visible(
    connection: Connection, sight: WorldSight, handle: Handle
  ): Step[AccountId] =
    val candidates = AgentTargets.nearby(sight).map(_.accountId).toSet
    EitherT(AccountTable.handles(connection, candidates).map(AgentTargets.byHandle(handle, candidates, _)))

  private[agent] def circle(
    connection: Connection, sight: WorldSight, id: CircleId, requireMember: Boolean, lock: Boolean = false
  ): Step[Unit] =
    val found = if lock then CircleTable.lock(connection, id)
      else CircleTable.inScene(connection, sight.self.avatar.location.scene).map(_.find(_.id == id))
    EitherT(found.map { row =>
      AgentTargets.circles(sight, row.toList).headOption match
        case None => Left(CommandError.NotFound("circle"))
        case Some(c) if requireMember && !c.members.contains(sight.self.avatar.accountId) =>
          Left(CommandError.Forbidden(ForbiddenReason.NotMember))
        case Some(_) => Right(())
    })

  private[agent] def invite(
    connection: Connection, actor: Actor, action: AgentAction.InviteTo, key: IdempotencyKey
  )(using WorldRuntime, RealtimeRuntime, Transactions): Step[Unit] =
    for
      sight <- EitherT(GetWorldSightMessage(actor.account.id).plan(connection))
      peer <- visible(connection, sight, action.to)
      _ <- circle(connection, sight, action.circle, requireMember = true)
      _ <- EitherT(InviteCircleMessage(actor, action.circle, peer, key).plan(connection))
    yield ()

  private[agent] def say(
    connection: Connection, actor: Actor, action: AgentAction.Say
  )(using WorldRuntime, RealtimeRuntime, KeyedLocks[ConversationId], Transactions): Step[Unit] =
    val resolve: Step[ConversationId] = action.to match
      case AgentTarget.Id(id) => EitherT.rightT(id)
      case AgentTarget.Person(_) =>
        for
          rel <- EitherT(GetRelationsMessage(actor.account.id).plan(connection))
          names <- EitherT.liftF(AccountTable.handles(connection, AgentTargets.acquaintances(rel)))
          room <- EitherT.fromEither[IO](AgentTargets.room(action.to, rel, names))
        yield room
    for
      room <- resolve
      sent <- EitherT(SendMessage(actor, room, action.text, action.key).plan(connection))
      _ <- EitherT(MarkReadMessage(actor, room, sent.seq).plan(connection))
    yield ()

  private[agent] def read(connection: Connection, actor: Actor, room: ConversationId)(
    using WorldRuntime, RealtimeRuntime
  ): Step[Unit] =
    for
      _ <- EitherT(CheckConversationAccessMessage(actor, room, AccessMode.Read).plan(connection))
      end <- EitherT.liftF(MessageTable.tail(connection, room))
      _ <- EitherT(MarkReadMessage(actor, room, end).plan(connection))
    yield ()

  private[agent] def answer(
    connection: Connection, actor: Actor, action: AgentAction.Answer
  )(using SocialRuntime, WorldRuntime, RealtimeRuntime, KeyedLocks[ConversationId], Transactions): Step[Unit] =
    val account = actor.account.id
    for
      rel <- EitherT(GetRelationsMessage(account).plan(connection))
      incoming = rel.incoming.filter(_.to == account)
      names <- EitherT.liftF(AccountTable.handles(connection, incoming.map(_.from).toSet))
      at <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      invite <- EitherT.fromEither[IO](AgentTargets.invitation(action.to, incoming, names, at))
      _ <- invite.subject match
        case InvitationSubject.Acquaint =>
          EitherT(RespondFriendMessage(actor, invite.from, InvitationSubject.Acquaint, action.accept)
            .plan(connection)).void
        case InvitationSubject.ToCircle(id) =>
          EitherT(RespondCircleMessage(actor, id, action.accept).plan(connection)).void
        case InvitationSubject.Promote | InvitationSubject.ToGroup(_) =>
          EitherT.leftT[IO, Unit](CommandError.Forbidden(ForbiddenReason.HumanOnly): CommandError)
    yield ()

  private[agent] def body(
    connection: Connection, account: AccountId, action: AgentAction.Body
  )(using WorldRuntime): Step[Unit] =
    def resolve(sight: WorldSight): Step[BodyState] = action.mode match
      case BodyMode.Idle => EitherT.rightT(BodyState.Idle)
      case BodyMode.Wander => EitherT.rightT(BodyState.Wander())
      case BodyMode.SeekCrowd => EitherT.rightT(BodyState.SeekCrowd())
      case BodyMode.GoTo(target) => EitherT.rightT(BodyState.GoTo(target))
      case BodyMode.Follow(handle) => visible(connection, sight, handle).map(BodyState.Follow(_, handle))
      case BodyMode.Stay(id) => circle(connection, sight, id, requireMember = true, lock = true).map(_ => BodyState.Stay(id))
    for
      sight <- EitherT(GetWorldSightMessage(account).plan(connection))
      _ <- EitherT.cond[IO](sight.revision == action.expected, (),
        CommandError.Conflict(ConflictReason.StaleWorld): CommandError)
      state <- resolve(sight)
      _ <- EitherT(SetBodyMessage(account, state, action.expected).plan(connection))
    yield ()

  private[agent] def block(
    connection: Connection, actor: Actor, action: AgentAction.Block
  )(using SocialRuntime, WorldRuntime, RealtimeRuntime, Transactions, AgentRuntime): Step[Unit] =
    val account = actor.account.id
    for
      reason <- EitherT.fromEither[IO](AgentAction.checkReason(action.reason))
      rel <- EitherT(GetRelationsMessage(account).plan(connection))
      online <- EitherT(GetAvatarsMessage().plan(connection))
      candidates = (AgentTargets.acquaintances(rel) ++ online.map(_.accountId)) - account
      names <- EitherT.liftF(AccountTable.handles(connection, candidates))
      other <- EitherT.fromEither[IO](AgentTargets.byHandle(action.to, candidates, names))
      _ <- EitherT(BlockMessage(actor, other).plan(connection))
      notice: AgentAction.Ask = AgentAction.Ask(s"已屏蔽 @${action.to}，原因是$reason。可在通讯录中解除屏蔽。",
        List("知道了", "我去看看"))
      _ <- EitherT.liftF(connection.afterCommit(
        OwnerQuestions.post(account, notice, None, Right(())).flatMap {
          case Right(()) => IO.unit
          case Left(_) => IO.println("Agent owner block notice was not delivered")
        }))
    yield ()
