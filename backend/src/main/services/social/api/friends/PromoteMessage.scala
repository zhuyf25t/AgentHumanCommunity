package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.{Invitation, InvitationSubject}
import services.social.tables.InvitationTable
import services.social.utils.{FriendshipRules, InvitationFlow}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason, Timestamp}
import services.world.api.{CheckSocialMessage, GetWorldInfoMessage, WorldRuntime}

/** Invite without reserving a permanent slot. Acceptance checks capacity again. */
final case class PromoteMessage(actor: Actor, to: AccountId)
    (using world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, Invitation]]:
  override def plan(connection: Connection): IO[Either[CommandError, Invitation]] =
    val me = actor.account.id
    val subject = InvitationSubject.Promote
    (for
      _ <- EitherT.fromEither[IO](FriendshipRules.human(actor))
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      _ <- EitherT(FriendshipRules.lockPair(connection, me, to))
      start <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      current <- EitherT.liftF(InvitationTable.pending(connection, me, to,
        subject, start, includeQueued = true))
      _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT(FriendshipRules.canPromote(connection, me, to, now, info.rules))
      _ <- EitherT.cond[IO](!current.exists(_.expiresAt.forall(now.isBefore)), (),
        CommandError.Conflict(ConflictReason.InvitationPending))
      offered <- EitherT.liftF(InvitationFlow.offer(connection, Invitation(me, to, subject, None),
        now, info.rules))
    yield offered._2).value
