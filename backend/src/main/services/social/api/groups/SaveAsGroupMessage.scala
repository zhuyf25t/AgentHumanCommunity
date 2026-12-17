package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import services.chat.objects.{ConversationCategory, ConversationId}
import services.chat.tables.ConversationTable
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{CircleRules, GroupBallot, InvitationFlow}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{CheckSocialMessage, GetWorldInfoMessage, WorldRuntime}
import services.world.objects.GameRules

/** 在来源圈锁内固定投票名单、写入候选群与公告。无可投对象时同一事务结算。 */
final case class SaveAsGroupMessage(actor: Actor, circle: CircleId, name: ChannelName)(
  using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
  tx: Transactions
) extends APIMessage[Either[CommandError, Group]]:
  override def plan(connection: Connection): IO[Either[CommandError, Group]] =
    val me = actor.account.id
    (for
      _ <- GroupBallot.human(actor)
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      current <- EitherT.fromOptionF(CircleTable.lock(connection, circle),
        CommandError.NotFound("circle"): CommandError)
      _ <- GroupBallot.check(CircleRules.canManage(current, me),
        CommandError.Forbidden(ForbiddenReason.NotCreator))
      settled = current.phase match
        case CirclePhase.Settled(_) => true
        case CirclePhase.Proposed(_) | CirclePhase.Forming(_) | CirclePhase.Dissolved => false
      _ <- GroupBallot.check(settled, CommandError.Conflict(ConflictReason.NotSettled))
      voting <- EitherT.liftF(GroupTable.voting(connection, circle))
      _ <- GroupBallot.check(!voting, CommandError.Conflict(ConflictReason.VotePending))
      _ <- GroupBallot.lockAccounts(connection, current.members.toSet)
      candidates <- EitherT.liftF(current.members.filterNot(_ == me).filterA(to =>
        BlockTable.blocked(connection, me, to).map(!_)))
      _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      deadline = now.plusSeconds(3600L * GameRules.groupVoteHours)
      needed = GameRules.groupMinMembers
      id <- EitherT.liftF(IO(GroupId.fromGenerated(UUID.randomUUID())))
      chat <- EitherT.liftF(IO(ConversationId.fromGenerated(UUID.randomUUID())))
      candidate = Group(id, chat, name, me, List(me), GroupPhase.Voting(deadline, needed))
      _ <- EitherT.liftF(ConversationTable.create(connection, chat, ConversationCategory.Group, now))
      _ <- EitherT.liftF(GroupTable.create(connection, candidate, circle, deadline, needed, now))
      joined <- EitherT.liftF(GroupMemberTable.join(connection, id, me, now))
      _ <- GroupBallot.check(joined, CommandError.Conflict(ConflictReason.AlreadyMember))
      _ <- EitherT.liftF(candidates.traverse_ { to =>
        val ballot = Invitation(me, to, InvitationSubject.ToGroup(id), Some(deadline))
        InvitationFlow.offer(connection, ballot, now, info.rules)
      })
      _ <- GroupBallot.lockChats(connection, List(chat, current.conversation))
      _ <- GroupBallot.announce(connection, current.conversation,
        s"@${actor.account.handle} 发起了永久群「${name.text}」的表决，请在 ${GameRules.groupVoteHours} 小时内选择是否加入。", now)
      result <- EitherT(GroupBallot.settle(connection, candidate, now, Set.empty, info.rules))
    yield result).value
