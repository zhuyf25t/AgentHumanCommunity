package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{GroupBallot, InvitationFlow}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{CheckSocialMessage, GetWorldInfoMessage, WorldRuntime}

/** 群主向自己的永久好友发出无期限邀请。实际名额在对方接受时分配。 */
final case class InviteGroupMessage(actor: Actor, group: GroupId, to: AccountId)(
  using world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Invitation]]:
  override def plan(connection: Connection): IO[Either[CommandError, Invitation]] =
    val me = actor.account.id
    (for
      _ <- GroupBallot.human(actor)
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      current <- EitherT.fromOptionF(GroupTable.lock(connection, group),
        CommandError.NotFound("group"): CommandError)
      _ <- GroupBallot.check(current.owner == me,
        CommandError.Forbidden(ForbiddenReason.GroupOwnerRequired))
      _ <- GroupBallot.check(current.phase != GroupPhase.Dissolved,
        CommandError.Conflict(ConflictReason.GroupDissolved))
      _ <- GroupBallot.check(current.phase == GroupPhase.Active,
        CommandError.Conflict(ConflictReason.GroupVoting))
      _ <- GroupBallot.lockAccounts(connection, Set(me, to))
      _ <- GroupBallot.vacancy(current, to)
      _ <- EitherT(GroupBallot.eligible(connection, me, to))
      _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
      pending <- EitherT.liftF(InvitationTable.pendingGroup(connection, group))
      _ <- GroupBallot.check(!pending.exists(_.to == to),
        CommandError.Conflict(ConflictReason.InvitationPending))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      request = Invitation(me, to, InvitationSubject.ToGroup(group), None)
      offered <- EitherT.liftF(InvitationFlow.offer(connection, request, now, info.rules))
    yield offered._2).value
