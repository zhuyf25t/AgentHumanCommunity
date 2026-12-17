package services.realtime.utils

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.objects.*
import services.system.objects.Timestamp
import services.world.objects.{AgentGate, Blocker}

private[realtime] final class GatewayState(
  val accounts: Map[AccountId, AccountTabs],
  val peers: Map[ConnectionId, Peer],
  val published: Map[AccountId, AgentGate],
  val leases: Map[ConnectionId, PilotLeaseId]
):
  private[realtime] def tabs(account: AccountId): AccountTabs =
    accounts.getOrElse(account, AccountTabs(Vector.empty, None))

  private[realtime] def replace(
    account: AccountId, next: AccountTabs, joining: Option[Peer],
    gate: AgentGate, grants: Map[ConnectionId, PageGrant]
  ): GatewayState =
    val old = tabs(account).tabs.map(_.id)
    val ids = next.tabs.map(_.id).toSet
    val kept = (peers ++ joining.map(p => p.id -> p)) -- old.filterNot(ids)
    val piloting = grants.collect { case (id, PageGrant.Pilot(lease)) => id -> lease }
    val retain = ids.nonEmpty || next.graceUntil.isDefined ||
      gate.presence.manualUntil.isDefined || gate.presence.scene.isDefined ||
      !gate.blockers.contains(Blocker.AgentOffline)
    new GatewayState(
      if retain then accounts.updated(account, next) else accounts - account,
      kept,
      if retain then published.updated(account, gate) else published - account,
      (leases -- old) ++ piloting
    )

  private[realtime] def recipients(account: AccountId): Vector[Peer] =
    tabs(account).tabs.flatMap(t => peers.get(t.id)).filter(_.account == account)
  private[realtime] def candidates: Set[AccountId] = accounts.keySet ++ published.keySet

  private[realtime] def spatial(account: AccountId, now: Timestamp): IO[List[(Tab, Peer)]] =
    tabs(account).tabs.toList.filter(TabPolicy.receivesSpatialFrames)
      .flatMap(t => peers.get(t.id).filter(_.account == account).map(t -> _))
      .filterA { case (_, peer) => peer.active(now) }

  private[realtime] def pilot(account: AccountId, lease: PilotLeaseId): Option[Peer] =
    tabs(account).tabs.find(t => t.page == PageKind.World && t.role == TabRole.Pilot &&
      leases.get(t.id).contains(lease)).flatMap(t => peers.get(t.id)).filter(_.account == account)

private[realtime] object GatewayState:
  private[realtime] val empty = new GatewayState(Map.empty, Map.empty, Map.empty, Map.empty)
