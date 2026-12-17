package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{GroupBallot, InvitationFlow}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{GetWorldInfoMessage, WorldRuntime}

/** 表决使用已送达的选票，活动群同意则复核当前群主和永久好友。拒绝不占名额。 */
final case class RespondGroupMessage(actor: Actor, group: GroupId, accept: Boolean)(
  using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions,
  world: WorldRuntime
) extends APIMessage[Either[CommandError, Group]]:
  override def plan(connection: Connection): IO[Either[CommandError, Group]] =
    val me = actor.account.id
    (for
      _ <- GroupBallot.human(actor)
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      current <- EitherT.fromOptionF(GroupTable.lock(connection, group),
        CommandError.NotFound("group"): CommandError)
      _ <- GroupBallot.check(current.phase != GroupPhase.Dissolved,
        CommandError.Conflict(ConflictReason.GroupDissolved))
      _ <- GroupBallot.lockRecipients(connection, group, Set(me, current.owner))
      pending <- EitherT.liftF(InvitationTable.pendingGroup(connection, group))
      delivered <- EitherT.liftF(InvitationTable.deliveredGroupRecipients(connection, group))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      timeValid = current.phase match
        case GroupPhase.Voting(deadline, _) => now.isBefore(deadline)
        case GroupPhase.Active => true
        case GroupPhase.Dissolved => false
      _ <- GroupBallot.check(timeValid, CommandError.Conflict(ConflictReason.VoteExpired))
      request <- EitherT.fromOption[IO](pending.find(i =>
        i.to == me && delivered.contains(me) && i.expiresAt.forall(t => now.isBefore(t))),
        CommandError.NotFound("invitation"): CommandError)
      _ <-
        if accept then validateAcceptance(connection, current, request)
        else EitherT.rightT[IO, CommandError](())
      consumed <- EitherT.liftF(InvitationTable.closeGroup(connection, group, me))
      _ <- GroupBallot.check(consumed, CommandError.NotFound("invitation"))
      _ <-
        if accept then
          for
            joined <- EitherT.liftF[IO, CommandError, Boolean](GroupMemberTable.join(connection, group, me, now))
            _ <- GroupBallot.check(joined, CommandError.Conflict(ConflictReason.AlreadyMember))
          yield ()
        else EitherT.rightT[IO, CommandError](())
      _ <- EitherT.liftF(GroupBallot.closed(connection, request, accept))
      _ <- EitherT.liftF(InvitationFlow.refresh(connection, me, now, info.rules))
      updated <- EitherT.fromOptionF(GroupTable.get(connection, group),
        CommandError.NotFound("group"): CommandError)
      result <- EitherT(GroupBallot.settle(connection, updated, now, Set(me), info.rules))
    yield result).value

  private def validateAcceptance(
    connection: Connection, current: Group, request: Invitation
  ): EitherT[IO, CommandError, Unit] =
    GroupBallot.vacancy(current, request.to).flatMap { _ =>
      current.phase match
        case GroupPhase.Active =>
          for
            _ <- GroupBallot.check(request.from == current.owner,
              CommandError.Forbidden(ForbiddenReason.GroupOwnerRequired))
            _ <- EitherT(GroupBallot.eligible(connection, current.owner, request.to))
          yield ()
        case GroupPhase.Voting(_, _) => EitherT.rightT[IO, CommandError](())
        case GroupPhase.Dissolved =>
          EitherT.leftT[IO, Unit](CommandError.Conflict(ConflictReason.GroupDissolved): CommandError)
    }
