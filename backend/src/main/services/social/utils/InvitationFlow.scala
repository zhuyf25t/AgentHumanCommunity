package services.social.utils

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{InvitationTable, MissedRequestTable}
import services.system.api.{Connection, Transactions}
import services.system.objects.Timestamp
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
  )(using realtime: RealtimeRuntime, tx: Transactions): IO[Invitation] =
    for
      _ <- MissedRequestTable.archiveExpired(connection, invitation.to, now)
      _ <- IO.raiseWhen(invitation.expiresAt.exists(deadline => !now.isBefore(deadline)))(
        new IllegalArgumentException("Expired invitation cannot enter the queue"))
      _ <- InvitationTable.enqueue(connection, invitation)
      batch <- deliver(connection, invitation.to, now, rules)
      current = batch.find(i => i.from == invitation.from && i.subject == invitation.subject)
    yield current.getOrElse(invitation)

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
