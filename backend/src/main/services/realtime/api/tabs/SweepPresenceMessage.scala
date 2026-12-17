package services.realtime.api

import cats.effect.IO
import cats.syntax.all.*
import scala.concurrent.duration.*
import services.identity.objects.AccountId
import services.realtime.objects.ConnectionId
import services.realtime.utils.{Peer, PresenceSync}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Only the periodic sweep captures IDs for login renewal. Other refreshes just reconcile. */
private[realtime] final case class SweepPresenceMessage(account: AccountId, verify: Set[ConnectionId])
    (using realtime: RealtimeRuntime) extends APIMessage[Either[CommandError, Unit]]:
  private def inspect(peer: Peer, connection: Connection): IO[Unit] =
    for
      active <- realtime.now.flatMap(peer.active)
      started <- IO.monotonic
      idle <- peer.timedOut(started, realtime.rules.connectionTimeoutSec.seconds)
      _ <- if !active || idle then peer.invalidate
           else if !verify(peer.id) then IO.unit
           else peer.expiry(connection).flatMap {
             case Some(end) => peer.confirm(started, end)
             case None => peer.invalidate
           }
    yield ()

  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    realtime.lock(connection, account) *> realtime.state.get.flatMap { state =>
      val tabs = state.tabs(account)
      state.recipients(account).traverse_(inspect(_, connection)) *>
        realtime.now.flatMap(PresenceSync.reconcile(connection, account, tabs, tabs, _, None)).map(_.void)
    }
