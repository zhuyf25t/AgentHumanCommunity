package services.realtime.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.objects.*
import services.realtime.utils.{GatewayState, PresenceSync, TabAccess}
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.{CommandError, ConflictReason, Timestamp}
import services.world.api.{StopWalkMessage, WalkMessage, WorldRuntime}

/** Ordered live input. Acceptance suppresses duplicate arrivals, never acknowledges completion. */
private[realtime] final case class HandleInputMessage(
  account: AccountId, id: ConnectionId, tabRevision: TabRevision, input: ClientFrame.Walk | ClientFrame.StopWalk
)(using realtime: RealtimeRuntime) extends APIMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    given WorldRuntime = realtime.world
    val (revision, seq) = input match
      case ClientFrame.Walk(version, walk) => (version, walk.seq)
      case ClientFrame.StopWalk(version, stop) => (version, stop)
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](realtime.lock(connection, account))
      peer <- EitherT(TabAccess.current(account, id, tabRevision, TabRole.Pilot))
      state <- EitherT.liftF[IO, CommandError, GatewayState](realtime.state.get)
      now <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      gate <- EitherT.fromOption[IO](state.published.get(account), TabAccess.denied)
      _ <- EitherT.cond[IO](PresenceSync.mode(gate) == ActorKind.Human && gate.presence.scene.isDefined &&
        gate.presence.revision == revision && !PresenceSync.expired(gate, now), (),
        CommandError.Conflict(ConflictReason.StaleWorld))
      fresh <- EitherT.liftF[IO, CommandError, Boolean](peer.freshStep(seq))
      _ <- EitherT[IO, CommandError, Unit](if !fresh then IO.pure(Right(())) else input match
        case ClientFrame.Walk(version, walk) => WalkMessage(account, version, walk).plan(connection)
        case ClientFrame.StopWalk(version, stop) => StopWalkMessage(account, version, stop).plan(connection))
      _ <- EitherT.liftF[IO, CommandError, Unit](TabAccess.guard(connection, peer, tabRevision, TabRole.Pilot))
      _ <- EitherT.liftF[IO, CommandError, Unit](connection.beforeCommit(realtime.now.map(at =>
        Either.cond(gate.presence.manualUntil.forall(at.isBefore), (), TabAccess.denied))))
      // The gateway lock is retained through this callback, so a stale-world rollback
      // cannot consume a sequence number or race the next frame on this socket.
      _ <- EitherT.liftF[IO, CommandError, Unit](connection.afterCommit(peer.acceptStep(seq).void))
    yield ()).value
