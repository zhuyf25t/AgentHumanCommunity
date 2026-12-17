package services.realtime.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.objects.PilotLeaseId
import services.realtime.utils.{GatewayState, PresenceSync}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.objects.{AgentGate, Blocker}

/** A lease is bound to one authenticated socket. Recheck it under the same account lock
  * before exposing a draft to a caller and once more immediately before commit. */
final case class GateMessage(account: AccountId, pilot: Option[PilotLeaseId] = None, settleOnRead: Boolean = false)
    (using realtime: RealtimeRuntime) extends APIMessage[Either[CommandError, AgentGate]]:
  private val denied = CommandError.Forbidden(ForbiddenReason.Pilot)

  private def check(state: GatewayState, gate: AgentGate, at: Timestamp): IO[Either[CommandError, Unit]] =
    pilot match
      case Some(lease) =>
        state.pilot(account, lease) match
          case Some(peer) if PresenceSync.mode(gate) == ActorKind.Human &&
            gate.presence.manualUntil.forall(at.isBefore) =>
            peer.active(at).map(ok => Either.cond(ok, (), denied))
          case _ => IO.pure(Left(denied))
      case None if gate.blockers.isEmpty =>
        val recent = gate.presence.agentLastSeen.exists(last =>
          at.isBefore(last.plusSeconds(realtime.rules.agentTimeoutSec.toLong)))
        IO.pure(Either.cond(recent, (), CommandError.Paused(List(Blocker.AgentOffline))))
      case None => IO.pure(Right(()))

  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](realtime.lock(connection, account))
      state <- EitherT.liftF[IO, CommandError, GatewayState](realtime.state.get)
      now <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      tabs = state.tabs(account)
      observed <- EitherT(PresenceSync.read(connection, account, tabs, now))
      gate <- EitherT[IO, CommandError, AgentGate](
        if !PresenceSync.expired(observed, now) then IO.pure(Right(observed))
        else if pilot.isDefined || !settleOnRead then
          realtime.refresh.tryOffer(account).as(Left(CommandError.Conflict(ConflictReason.StaleWorld)))
        else PresenceSync.reconcile(connection, account, tabs, tabs, now, None))
      _ <- EitherT(check(state, gate, now))
      _ <- EitherT.liftF[IO, CommandError, Unit](connection.beforeCommit(
        (realtime.state.get, realtime.now).tupled.flatMap { case (latest, at) => check(latest, gate, at) }))
    yield gate).value
