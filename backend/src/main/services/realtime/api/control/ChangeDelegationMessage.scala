package services.realtime.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.realtime.objects.AccountTabs
import services.realtime.utils.PresenceSync
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason, Timestamp}
import services.world.api.CommitDelegationMessage
import services.world.objects.{AgentGate, DelegationRequest}

/** A late manual takeover must never extend a lapsed delegation period. */
final case class ChangeDelegationMessage(account: AccountId, request: DelegationRequest)
    (using realtime: RealtimeRuntime) extends APIMessage[Either[CommandError, AgentGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](realtime.lock(connection, account))
      tabs <- EitherT.liftF[IO, CommandError, AccountTabs](realtime.state.get.map(_.tabs(account)))
      now <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      current <- EitherT(PresenceSync.read(connection, account, tabs, now))
      _ <- EitherT[IO, CommandError, Unit](
        if PresenceSync.expired(current, now) || current.presence.revision != request.expected then
          realtime.refresh.tryOffer(account).as(Left(CommandError.Conflict(ConflictReason.StaleWorld)))
        else CommitDelegationMessage(account, request.choice, request.expected)(using realtime.world).plan(connection))
      changed <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      gate <- EitherT(PresenceSync.reconcile(connection, account, tabs, tabs, changed, None))
    yield gate).value
