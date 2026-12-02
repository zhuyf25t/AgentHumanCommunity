package ahc.services.realtime.objects

import ahc.services.identity.objects.ActorKind
import ahc.services.realtime.objects.RealtimeTypes.ConnectionId
import ahc.services.world.objects.{GameRules, Presence}
import ahc.shared.SharedTypes.Timestamp

final case class Tab(id: ConnectionId, role: TabRole) // [FROZEN]

/** 按打开顺序保存连接；接管只交换角色，不改变顺序。 */
final case class AccountTabs(tabs: Vector[Tab], graceUntil: Option[Timestamp]) // [FROZEN]
object AccountTabs:
  val empty: AccountTabs = AccountTabs(Vector.empty, None)

object TabSessions: // [FROZEN]
  def connect(s: AccountTabs, id: ConnectionId, delegation: ActorKind, home: Boolean = false): (AccountTabs, TabRole) =
    s.tabs.find(_.id == id) match
      case Some(tab) => (s, tab.role)
      case None =>
        val role = delegation match
          case ActorKind.Agent => TabRole.Monitor
          case ActorKind.Human if home => TabRole.Monitor
          case ActorKind.Human => if s.tabs.exists(_.role == TabRole.Pilot) then TabRole.Occupied else TabRole.Pilot
        (AccountTabs(s.tabs :+ Tab(id, role), None), role)

  def assignRoles(s: AccountTabs, delegation: ActorKind, home: Set[ConnectionId] = Set.empty): (AccountTabs, List[(ConnectionId, TabRole)]) =
    val pilot = s.tabs.find(tab => !home(tab.id)).map(_.id)
    val tabs = s.tabs.map { tab =>
      val role = delegation match
        case ActorKind.Agent => TabRole.Monitor
        case ActorKind.Human if home(tab.id) => TabRole.Monitor
        case ActorKind.Human => if pilot.contains(tab.id) then TabRole.Pilot else TabRole.Occupied
      tab.copy(role = role)
    }
    val changes = s.tabs.zip(tabs).collect {
      case (before, after) if before.role != after.role => after.id -> after.role
    }
    (s.copy(tabs = tabs), changes.toList)

  def disconnect(s: AccountTabs, id: ConnectionId, now: Timestamp, rules: GameRules): (AccountTabs, List[(ConnectionId, TabRole)]) =
    s.tabs.find(_.id == id) match
      case None => (s, Nil)
      case Some(removed) =>
        val remaining = s.tabs.filterNot(_.id == id)
        if remaining.isEmpty then
          (AccountTabs(Vector.empty, Some(now.plusSeconds(rules.presenceGraceSec))), Nil)
        else if removed.role == TabRole.Pilot && remaining.exists(_.role == TabRole.Occupied) then
          val index = remaining.indexWhere(_.role == TabRole.Occupied)
          val pilot = remaining(index).copy(role = TabRole.Pilot)
          (AccountTabs(remaining.updated(index, pilot), None), List(pilot.id -> pilot.role))
        else (AccountTabs(remaining, None), Nil)

  def takeOver(s: AccountTabs, id: ConnectionId): (AccountTabs, List[(ConnectionId, TabRole)]) =
    val to = s.tabs.indexWhere(tab => tab.id == id && tab.role == TabRole.Occupied)
    val from = s.tabs.indexWhere(_.role == TabRole.Pilot)
    if to < 0 || from < 0 then (s, Nil)
    else
      val pilot = Tab(id, TabRole.Pilot)
      val occupied = s.tabs(from).copy(role = TabRole.Occupied)
      val tabs = s.tabs.updated(from, occupied).updated(to, pilot)
      (s.copy(tabs = tabs), List(occupied.id -> occupied.role, pilot.id -> pilot.role))

  def graceExpired(s: AccountTabs, now: Timestamp): Boolean =
    s.tabs.isEmpty && s.graceUntil.exists(until => !now.isBefore(until))

  def presence(s: AccountTabs, delegation: ActorKind, agentLastSeen: Option[Timestamp]): Presence =
    Presence(delegation, s.tabs.size, s.graceUntil, agentLastSeen)
