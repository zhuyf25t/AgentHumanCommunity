package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.chat.tables.ConversationTable
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{GroupBallot, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{GetWorldInfoMessage, WorldRuntime}
import services.world.objects.GameRules

/** 移除本人的历史访问权。群主退出时按入群顺序继任，未达人数下限的群转为留档。 */
final case class LeaveGroupMessage(actor: Actor, group: GroupId)(
  using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions,
  world: WorldRuntime
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    (for
      _ <- GroupBallot.human(actor)
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      current <- EitherT.fromOptionF(GroupTable.lock(connection, group),
        CommandError.NotFound("group"): CommandError)
      _ <- GroupBallot.check(current.phase == GroupPhase.Active || current.phase == GroupPhase.Dissolved,
        CommandError.Conflict(ConflictReason.GroupVoting))
      _ <- GroupBallot.check(current.members.contains(me),
        CommandError.Forbidden(ForbiddenReason.NotMember))
      remaining = current.members.filterNot(_ == me)
      dissolve = current.phase == GroupPhase.Active && remaining.sizeIs < GameRules.groupMinMembers
      withdraw = current.owner == me || dissolve
      _ <-
        if withdraw then GroupBallot.lockRecipients(connection, group, Set(me))
        else EitherT.rightT[IO, CommandError](())
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      notified <- EitherT.liftF(
        if withdraw then GroupBallot.withdraw(connection, group, now, info.rules)
        else IO.pure(Set.empty[AccountId]))
      removed <- EitherT.liftF(GroupMemberTable.leave(connection, group, me))
      _ <- GroupBallot.check(removed, CommandError.Forbidden(ForbiddenReason.NotMember))
      updated <- remaining match
        case Nil =>
          for
            deleted <- EitherT.liftF[IO, CommandError, Boolean](
              ConversationTable.deleteGroup(connection, current.conversation))
            _ <- GroupBallot.check(deleted, CommandError.NotFound("conversation"))
          yield current.copy(members = Nil, phase = GroupPhase.Dissolved)
        case first :: _ =>
          val owner = if current.owner == me then first else current.owner
          for
            _ <- EitherT.liftF[IO, CommandError, Unit](
              GroupTable.owner(connection, group, owner).whenA(current.owner == me))
            _ <-
              if dissolve then
                for
                  _ <- EitherT.liftF[IO, CommandError, Unit](GroupTable.dissolve(connection, group, now))
                  _ <- GroupBallot.announce(connection, current.conversation,
                    "成员不足，群已解散，记录仍可查看", now)
                yield ()
              else EitherT.rightT[IO, CommandError](())
            phase = if dissolve then GroupPhase.Dissolved else current.phase
          yield current.copy(owner = owner, members = remaining, phase = phase)
      _ <- EitherT.liftF(SocialSignals.group(connection, updated, notified + me))
    yield ()).value
