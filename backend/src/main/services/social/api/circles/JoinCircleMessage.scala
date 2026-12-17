package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.*
import services.social.utils.InvitationFlow

/** 开放黄圈允许现场加入。先清掉同一人的候场和邀请，再登记一次成员和公告。 */
final case class JoinCircleMessage(actor: Actor, circle: CircleId)(
    using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
    tx: Transactions
) extends APIMessage[Either[CommandError, Circle]]:
  override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
    val me = actor.account.id
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.lockAccounts(connection, Set(me))
      _ <- CircleAccess.check(current.phase == CirclePhase.Settled(Openness.Open),
        CommandError.Conflict(ConflictReason.CircleClosed))
      _ <- CircleAccess.requireOpen(snapshot, current.center)
      _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      here = avatars.find(_.accountId == me).map(_.location)
      _ <- EitherT.fromEither[IO](CircleRules.inRange(current.center, here, info.rules))
      _ <- CircleAccess.check(!current.members.contains(me), CommandError.Conflict(ConflictReason.AlreadyMember))
      now <- EitherT.liftF(CircleAccess.now)
      _ <- EitherT.liftF(CircleArrivalTable.consumeArrival(connection, circle, me))
      invited <- EitherT.liftF(InvitationTable.forCircle(connection, circle).map(_.find(_.to == me)))
      _ <- EitherT.liftF(invited.traverse_ { invitation =>
        for
          delivered <- InvitationTable.deliveredCircleRecipients(connection, circle)
          _ <- InvitationTable.clearCircleInvitation(connection, circle, me)
          _ <- if delivered.contains(me) then
            CircleMembership.closeInvitation(connection, invitation, true, now, info.rules)
          else InvitationFlow.refresh(connection, me, now, info.rules).void
        yield ()
      })
      joined <- EitherT(CircleMembership.enter(connection, current, me, now, info.rules))
      _ <- EitherT(SocialSignals.circle(connection, joined, Set.empty))
    yield joined).value
