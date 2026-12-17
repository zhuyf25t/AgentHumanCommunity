package services.realtime.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.api.{PublishRealtimeMessage, RealtimeRuntime}
import services.realtime.objects.*
import services.system.api.Connection
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.*
import services.world.objects.*

private[realtime] object PresenceSync:
  private val stale = CommandError.Conflict(ConflictReason.StaleWorld)

  private[realtime] def graceUntil(
    previous: Option[Presence], current: Presence,
    lastWorldClosedAt: Option[Timestamp], now: Timestamp, rules: GameRules
  ): Option[Timestamp] =
    if current.scene.isEmpty || current.delegation != ActorKind.Human || current.worldPages != 0
    then None
    else
      val since =
        if previous.exists(_.delegation == ActorKind.Agent) then Some(now)
        else if previous.exists(_.worldPages > 0) then lastWorldClosedAt.orElse(Some(now))
        else None
      since.map(_.plusSeconds(rules.presenceGraceSec.toLong)).orElse(current.browserGraceUntil)
        .orElse(previous.flatMap(_.browserGraceUntil))

  private[realtime] def status(tab: Tab, progress: WalkProgress): Option[ServerFrame.Status] =
    Option.when(TabPolicy.receivesSpatialFrames(tab)) {
      ServerFrame.Status(progress.revision, progress.self,
        progress.resolvedThrough.filter(_ => tab.role == TabRole.Pilot))
    }

  private[realtime] def matches(account: AccountId, gate: AgentGate, progress: WalkProgress): Boolean =
    val avatar = progress.self.avatar
    avatar.accountId == account && gate.presence.revision == progress.revision &&
      gate.presence.scene.contains(avatar.location.scene)

  private[realtime] def mode(gate: AgentGate): ActorKind =
    if gate.blockers.contains(Blocker.HumanControl) then ActorKind.Human else ActorKind.Agent

  private[realtime] def expired(gate: AgentGate, now: Timestamp): Boolean =
    val p = gate.presence
    p.manualUntil.exists(deadline => !now.isBefore(deadline)) ||
      (p.scene.isDefined && (p.delegation match
        case ActorKind.Human => p.worldPages == 0 && p.browserGraceUntil.forall(end => !now.isBefore(end))
        case ActorKind.Agent => p.manualUntil.isEmpty && gate.blockers.contains(Blocker.AgentOffline)
      ))

  private def worldCount(tabs: AccountTabs): Int = tabs.tabs.count(_.page == PageKind.World)

  private def active(tabs: AccountTabs, state: GatewayState, now: Timestamp): IO[AccountTabs] =
    tabs.tabs.toList.filterA { t =>
      state.peers.get(t.id).fold(IO.pure(false))(peer => peer.active(now)
        .flatTap(ok => peer.invalidate.unlessA(ok)))
    }.map(kept => tabs.copy(tabs = kept.toVector))

  /** Read the authoritative world and use the first observed disconnection for grace,
    * even when a prior attempt to remove a tab rolled back. */
  private def current(
    connection: Connection, account: AccountId, tabs: AccountTabs, now: Timestamp, state: GatewayState
  )(using realtime: RealtimeRuntime): IO[Either[CommandError, AgentGate]] =
    given WorldRuntime = realtime.world
    val old = state.published.get(account).map(_.presence)
    val alive = tabs.tabs.map(_.id).toSet
    val removed = state.tabs(account).tabs.filter(t => t.page == PageKind.World && !alive(t.id))
    (for
      ends <- EitherT.liftF[IO, CommandError, List[Option[Timestamp]]](
        removed.toList.flatMap(t => state.peers.get(t.id)).traverse(_.ended))
      p <- EitherT(GetWorldPresenceMessage(account, worldCount(tabs), tabs.graceUntil).plan(connection))
      deadline = graceUntil(old, p, ends.flatten.maxOption, now, realtime.rules)
      gate <- EitherT(EvaluateGateMessage(p.copy(browserGraceUntil = deadline), now, realtime.rules).plan(connection))
    yield gate).value

  private[realtime] def read(
    connection: Connection, account: AccountId, tabs: AccountTabs, now: Timestamp
  )(using realtime: RealtimeRuntime): IO[Either[CommandError, AgentGate]] =
    realtime.state.get.flatMap(state => active(tabs, state, now).flatMap(current(connection, account, _, now, state)))

  /** Settle an overdue handover before adding a browser or renewing agent activity. */
  private[realtime] def settle(
    connection: Connection, account: AccountId, gate: AgentGate, now: Timestamp
  )(using realtime: RealtimeRuntime): IO[Either[CommandError, Unit]] =
    val p = gate.presence
    if expired(gate, now) then
      ExpireWorldMessage(account, p.revision, p.worldPages, p.browserGraceUntil)(using realtime.world).plan(connection)
    else IO.pure(Right(()))

  private def pilot(tabs: AccountTabs): Option[Tab] = tabs.tabs.find(_.role == TabRole.Pilot)

  private def grantsFor(
    state: GatewayState, before: AccountTabs, next: AccountTabs
  ): IO[Either[CommandError, Map[ConnectionId, PageGrant]]] =
    next.tabs.toList.traverse { tab =>
      val grant: IO[Option[PageGrant]] = tab.role match
        case TabRole.Monitor => IO.pure(Some(PageGrant.Monitor))
        case TabRole.Occupied => IO.pure(Some(PageGrant.Occupied))
        case TabRole.Pilot if pilot(before).contains(tab) =>
          IO.pure(state.leases.get(tab.id).map(PageGrant.Pilot.apply))
        case TabRole.Pilot =>
          IO(Some(PageGrant.Pilot(PilotLeaseId.issued(UUID.randomUUID()))))
      grant.map(_.map(tab.id -> _))
    }.flatMap { entries =>
      val grants = entries.flatten.toMap
      val valid = grants.size == next.tabs.size && next.tabs.count(_.role == TabRole.Pilot) <= 1 &&
        next.tabs.forall(t => t.page != PageKind.Home || t.role == TabRole.Monitor)
      if valid then IO.pure(Right(grants))
      else next.tabs.toList.filterNot(t => grants.contains(t.id))
        .flatMap(t => state.peers.get(t.id)).traverse_(_.invalidate)
        .as(Left(CommandError.Forbidden(ForbiddenReason.Pilot)))
    }

  private def publish(
    account: AccountId, state: GatewayState, before: AccountTabs, next: AccountTabs,
    joining: Option[Peer], gate: AgentGate, grants: Map[ConnectionId, PageGrant],
    info: Option[WorldInfo], progress: Option[WalkProgress]
  )(using realtime: RealtimeRuntime): IO[Unit] =
    val prior = state.published.get(account)
    val changed = !prior.exists(old => old.copy(
      presence = old.presence.copy(agentLastSeen = gate.presence.agentLastSeen)) == gate)
    val replaced = !prior.exists(old => old.presence.revision == gate.presence.revision &&
      old.presence.scene == gate.presence.scene)
    val roles = TabPolicy.changes(before, next).map(_.id).toSet
    def project(tab: Tab): List[ServerFrame.Status] = progress.flatMap(status(tab, _)).toList
    val welcome = joining.traverse_ { peer =>
      (next.tabs.find(_.id == peer.id), info) match
        case (Some(tab), Some(world)) =>
          peer.deliver(peer.out.batch(ServerFrame.Welcome(grants(tab.id), world, gate) :: project(tab)))
        case _ => peer.invalidate
    }
    val refresh = next.tabs.toList.traverse_ { tab =>
      state.peers.get(tab.id).traverse_ { peer =>
        val changes = Option.when(changed)(ServerFrame.GateChanged(gate)).toList ++
          Option.when(roles(tab.id))(ServerFrame.RoleChanged(grants(tab.id))).toList
        val reset = replaced || roles(tab.id)
        val frames = changes ++ (if changed || reset then project(tab) else Nil)
        peer.deliver(peer.out.motion(None).whenA(reset) *> peer.out.batch(frames).whenA(frames.nonEmpty))
      }
    }
    val item = BusItem.Domain(Set(account), Event.World(WorldEvent.GateChanged(account, gate)))
    welcome *> realtime.state.update(_.replace(account, next, joining, gate, grants)) *>
      refresh *> realtime.tx.live(PublishRealtimeMessage(item)).void.whenA(changed)

  /** Caller owns the gateway account lock through commit. No candidate grant is published on rollback. */
  private[realtime] def reconcile(
    connection: Connection, account: AccountId, before: AccountTabs,
    next: AccountTabs, now: Timestamp, joining: Option[Peer]
  )(using realtime: RealtimeRuntime): IO[Either[CommandError, AgentGate]] =
    given WorldRuntime = realtime.world
    (for
      state <- EitherT.liftF[IO, CommandError, GatewayState](realtime.state.get)
      kept <- EitherT.liftF[IO, CommandError, AccountTabs](active(
        next.copy(tabs = next.tabs.filterNot(t => joining.exists(_.id == t.id))), state, now))
      original <- EitherT(current(connection, account, kept, now, state))
      _ <- EitherT(settle(connection, account, original, now))
      settled <- EitherT[IO, CommandError, AgentGate](
        if expired(original, now) then current(connection, account, kept, now, state)
        else IO.pure(Right(original)))
      arrived = next.tabs.filter(t => joining.exists(_.id == t.id))
      assigned = TabPolicy.assign(kept.copy(tabs = kept.tabs ++ arrived), mode(settled))
      _ <- EitherT.cond[IO](joining.forall(p => assigned.tabs.exists(_.id == p.id)), (), stale)
      removed = before.tabs.filterNot(t => assigned.tabs.exists(_.id == t.id))
      _ <- EitherT.liftF[IO, CommandError, Unit](
        removed.toList.flatMap(t => state.peers.get(t.id)).traverse_(_.invalidate))
      change = pilot(before) != pilot(assigned) && mode(settled) == ActorKind.Human &&
        settled.presence.scene.isDefined && state.published.get(account).exists(mode(_) == ActorKind.Human)
      _ <- EitherT(if change then ResetWalkMessage(account).plan(connection) else IO.pure(Right(())))
      at <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      gate <- EitherT(current(connection, account, assigned, at, state))
      _ <- EitherT.cond[IO](mode(gate) == mode(settled) && !expired(gate, at), (), stale)
      finalTabs = assigned.copy(graceUntil = gate.presence.browserGraceUntil)
      grants <- EitherT(grantsFor(state, before, finalTabs))
      progress <- (gate.presence.scene.filter(_ => finalTabs.tabs.exists(TabPolicy.receivesSpatialFrames))).traverse(
        _ => EitherT(GetWalkProgressMessage(account).plan(connection)))
      _ <- EitherT.cond[IO](progress.forall(matches(account, gate, _)), (), stale)
      info <- joining.traverse(_ => EitherT(GetWorldInfoMessage().plan(connection)))
      _ <- EitherT.liftF[IO, CommandError, Unit](connection.afterCommit(
        publish(account, state, before, finalTabs, joining, gate, grants, info, progress)))
    yield gate).value
