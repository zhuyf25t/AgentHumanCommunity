package services.realtime.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.objects.*
import services.realtime.utils.{PresenceSync, TabAccess, TabPolicy}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, Timestamp}

/** Recheck the original published tab generation while transferring control. */
private[realtime] final case class TakeOverMessage(account: AccountId, id: ConnectionId, tabRevision: TabRevision)
    (using realtime: RealtimeRuntime) extends NoRequestMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](realtime.lock(connection, account))
      peer <- EitherT(TabAccess.current(account, id, tabRevision, TabRole.Occupied))
      before <- EitherT.liftF[IO, CommandError, AccountTabs](realtime.state.get.map(_.tabs(account)))
      now <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      gate <- EitherT(PresenceSync.read(connection, account, before, now))
      _ <- EitherT.cond[IO](PresenceSync.mode(gate) == ActorKind.Human && !PresenceSync.expired(gate, now),
        (), TabAccess.denied)
      _ <- EitherT.liftF[IO, CommandError, Unit](TabAccess.guard(connection, peer, tabRevision, TabRole.Occupied))
      _ <- EitherT(PresenceSync.reconcile(connection, account, before, TabPolicy.takeOver(before, id), now, None))
    yield ()).value
