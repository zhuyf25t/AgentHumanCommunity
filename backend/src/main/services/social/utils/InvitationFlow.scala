package services.social.utils

import cats.effect.IO
import cats.syntax.all.*
import io.circe.syntax.*
import services.identity.objects.AccountId
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{InvitationTable, MissedRequestTable, SocialInviteReceiptTable}
import services.system.api.{Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason, IdempotencyKey, Timestamp}
import services.world.objects.GameRules

/** The caller holds the recipient's account row for the entire refresh or offer. */
private[social] object InvitationFlow:
  private[social] def refresh(
    connection: Connection, to: AccountId, now: Timestamp, rules: GameRules
  )(using realtime: RealtimeRuntime, tx: Transactions): IO[List[Invitation]] =
    MissedRequestTable.archiveExpired(connection, to, now) *>
      deliver(connection, to, now, rules)

  private[social] def offer(
    connection: Connection, invitation: Invitation, now: Timestamp, rules: GameRules
  )(using realtime: RealtimeRuntime, tx: Transactions): IO[(Long, Invitation)] =
    for
      _ <- MissedRequestTable.archiveExpired(connection, invitation.to, now)
      _ <- IO.raiseWhen(invitation.expiresAt.exists(deadline => !now.isBefore(deadline)))(
        new IllegalArgumentException("Expired invitation cannot enter the queue"))
      arrival <- InvitationTable.enqueue(connection, invitation)
      batch <- deliver(connection, invitation.to, now, rules)
      current = batch.find(i => i.from == invitation.from && i.subject == invitation.subject)
    yield arrival -> current.getOrElse(invitation)

  private[social] def deliver(
    connection: Connection, to: AccountId, now: Timestamp, rules: GameRules
  )(using realtime: RealtimeRuntime, tx: Transactions): IO[List[Invitation]] =
    for
      admitted <- InvitationTable.admit(connection, to, rules.pendingRequestCap,
        now.plusSeconds(rules.inviteTtlSec.toLong))
      _ <- IO.raiseUnless(Invitation.validDelivered(admitted) && admitted.forall(_.to == to))(
        new IllegalStateException("Invalid invitation delivery"))
      _ <- admitted.traverse_(inv =>
        SocialSignals.publish(connection, SocialEvent.InvitationSent(inv), Set(inv.from, inv.to)))
    yield admitted

  /** Take the transaction lock even when no receipt has ever existed for this key. */
  private[social] def replay(
    connection: Connection, sender: AccountId, scope: InviteScope.Acquaint.type | InviteScope.CircleInvite.type,
    key: IdempotencyKey, action: String
  ): IO[Either[CommandError, Option[Invitation]]] =
    for
      _ <- SocialInviteReceiptTable.lockKey(connection, sender, scope, key)
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      stored <- SocialInviteReceiptTable.find(connection, sender, scope, key, now)
      replayed <- stored match
        case None => IO.pure(Right(None))
        case Some((fingerprint, _)) if fingerprint != action =>
          IO.pure(Left(CommandError.Conflict(ConflictReason.IdempotencyKey)))
        case Some((_, json)) =>
          for
            invitation <- IO.fromEither(json.as[Invitation])
            _ <- verify(sender, scope, action, invitation)
          yield Right(Some(invitation))
    yield replayed

  private[social] def verify(
    sender: AccountId, scope: InviteScope.Acquaint.type | InviteScope.CircleInvite.type,
    action: String, invitation: Invitation
  ): IO[Unit] =
    val matches = (scope, invitation.subject) match
      case (InviteScope.Acquaint, InvitationSubject.Acquaint) =>
        action == invitation.to.toString
      case (InviteScope.CircleInvite, InvitationSubject.ToCircle(circle)) =>
        action == s"$circle/${invitation.to}"
      case _ => false
    IO.raiseUnless(matches && sender == invitation.from)(
      new IllegalStateException("Invitation receipt does not match its owner, scope or target"))

  private[social] def remember(
    connection: Connection, sender: AccountId, scope: InviteScope.Acquaint.type | InviteScope.CircleInvite.type,
    key: IdempotencyKey, action: String, invitation: Invitation, now: Timestamp,
    newAgentGreet: Option[AccountId] = None
  ): IO[Either[CommandError, Unit]] =
    for
      _ <- verify(sender, scope, action, invitation)
      stored <- SocialInviteReceiptTable.remember(connection, sender, scope, key, action,
        invitation.asJson, now, newAgentGreet)
    yield Either.cond(stored, (), CommandError.Conflict(ConflictReason.IdempotencyKey))
