package services.realtime.utils

import scala.annotation.tailrec
import services.identity.objects.ActorKind
import services.realtime.objects.*

private[realtime] object TabPolicy:
  private[realtime] def open(
    state: AccountTabs, id: ConnectionId, page: PageKind, mode: ActorKind
  ): AccountTabs =
    if state.tabs.exists(_.id == id) then state
    else
      val role =
        if mode == ActorKind.Agent || page == PageKind.Home then TabRole.Monitor
        else if state.tabs.exists(_.role == TabRole.Pilot) then TabRole.Occupied
        else TabRole.Pilot
      assign(state.copy(tabs = state.tabs :+ Tab(id, page, role, TabRevision.initial)), mode)

  private[realtime] def close(state: AccountTabs, id: ConnectionId): AccountTabs =
    state.copy(tabs = state.tabs.filterNot(_.id == id))

  private[realtime] def takeOver(state: AccountTabs, id: ConnectionId): AccountTabs =
    if state.tabs.exists(t => t.id == id && t.page == PageKind.World && t.role == TabRole.Occupied)
    then elect(state, ActorKind.Human, Some(id))
    else state

  private[realtime] def assign(state: AccountTabs, mode: ActorKind): AccountTabs =
    elect(state, mode, None)

  // Re-run election from the original revisions if any candidate cannot change roles.
  @tailrec
  private def elect(state: AccountTabs, mode: ActorKind, preferred: Option[ConnectionId]): AccountTabs =
    val world = state.tabs.filter(_.page == PageKind.World)
    val pilot = world.find(t => preferred.contains(t.id))
      .orElse(world.find(_.role == TabRole.Pilot)).orElse(world.headOption)
    val proposed = state.tabs.map { t =>
      val role =
        if mode == ActorKind.Agent || t.page == PageKind.Home then TabRole.Monitor
        else if pilot.exists(_.id == t.id) then TabRole.Pilot
        else TabRole.Occupied
      if t.role == role then Some(t)
      else TabRevision.next(t.revision).map(r => t.copy(role = role, revision = r))
    }
    if proposed.forall(_.isDefined) then state.copy(tabs = proposed.flatten)
    else
      val survivors = state.tabs.zip(proposed).collect { case (old, Some(_)) => old }
      elect(state.copy(tabs = survivors), mode, preferred)

  private[realtime] def changes(before: AccountTabs, after: AccountTabs): List[Tab] =
    val old = before.tabs.map(t => t.id -> t).toMap
    after.tabs.filter(t => old.get(t.id).exists(_ != t)).toList

  private[realtime] def receivesSpatialFrames(tab: Tab): Boolean =
    (tab.page, tab.role) match
      case (PageKind.World, TabRole.Pilot | TabRole.Monitor) => true
      case (PageKind.World, TabRole.Occupied) | (PageKind.Home, _) => false
