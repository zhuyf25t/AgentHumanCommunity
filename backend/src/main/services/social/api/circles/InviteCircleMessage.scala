package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{BlockTable, InvitationTable}
import services.social.utils.{CircleAccess, CircleRules, InvitationFlow}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.*
import services.world.api.{CheckSocialMessage, GetWorldInfoMessage, GetWorldSightMessage, WorldRuntime}
import services.world.objects.GameRules

/** 先校验回执，再在圈锁内复核成员、开放性、视野与屏蔽。候场者也不能重复邀请。 */
final case class InviteCircleMessage(
  actor: Actor,
  circle: CircleId,
  to: AccountId,
  key: IdempotencyKey
)
    (using
  world: WorldRuntime,
  realtime: RealtimeRuntime,
  tx: Transactions
)
  extends APIMessage[Either[CommandError, Invitation]]:
  override def plan(connection: Connection): IO[Either[CommandError, Invitation]] =
    val me = actor.account.id
    val action = s"$circle/$to"
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      _ <- CircleAccess.check(me != to, CommandError.Invalid("to", "不能邀请自己"))
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      previous <- EitherT(InvitationFlow.replay(connection, me, InviteScope.CircleInvite, key, action))
      result <- previous match
        case Some(invitation) => EitherT.rightT[IO, CommandError](invitation)
        case None => invite(connection, action, snapshot, info.rules)
    yield result).value

  private def invite(connection: Connection, action: String, snapshot: ArtSnapshot, rules: GameRules)
      : EitherT[IO, CommandError, Invitation] =
    val me = actor.account.id
    val participants = Set(me, to)
    for
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.lockAccounts(connection, participants)
      _ <- CircleAccess.check(current.members.contains(me), CommandError.Forbidden(ForbiddenReason.NotMember))
      _ <- current.phase match
        case CirclePhase.Forming(_) | CirclePhase.Settled(Openness.Open) => EitherT.rightT[IO, CommandError](())
        case CirclePhase.Settled(Openness.Closed) =>
          CircleAccess.check(CircleRules.canManage(current, me), CommandError.Forbidden(ForbiddenReason.NotCreator))
        case CirclePhase.Proposed(_) | CirclePhase.Dissolved =>
          CircleAccess.check(false, CommandError.Conflict(ConflictReason.CircleClosed))
      _ <- CircleAccess.requireOpen(snapshot, current.center)
      _ <- EitherT(CheckSocialMessage(me, participants).plan(connection))
      sight <- EitherT(GetWorldSightMessage(me, participants).plan(connection))
      _ <- CircleAccess.check(sight.nearby.exists(p =>
        p.accountId == to && p.location.scene == sight.self.avatar.location.scene),
        CommandError.OutOfRange(rules.visionRadius.toDouble))
      blocked <- EitherT.liftF(BlockTable.blocked(connection, me, to))
      _ <- CircleAccess.check(!blocked, CommandError.Forbidden(ForbiddenReason.Blocked))
      _ <- CircleAccess.check(!current.members.contains(to), CommandError.Conflict(ConflictReason.AlreadyMember))
      pending <- EitherT.liftF(InvitationTable.hasCircleRequest(connection, circle, to))
      _ <- CircleAccess.check(!pending, CommandError.Conflict(ConflictReason.InvitationPending))
      ticket = Invitation(me, to, InvitationSubject.ToCircle(circle), None)
      now <- EitherT.liftF(CircleAccess.now)
      offered <- EitherT.liftF(InvitationFlow.offer(connection, ticket, now, rules))
      _ <- EitherT(InvitationFlow.remember(connection, me, InviteScope.CircleInvite, key, action, offered._2, now))
    yield offered._2
