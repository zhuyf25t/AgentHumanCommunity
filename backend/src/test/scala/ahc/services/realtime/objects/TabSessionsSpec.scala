package ahc.services.realtime.objects

import ahc.services.identity.objects.ActorKind
import ahc.services.realtime.objects.RealtimeTypes.ConnectionId
import ahc.services.realtime.objects.TabRole.{Monitor, Occupied, Pilot}
import ahc.services.world.objects.{GameRules, Presence}
import ahc.shared.Blocker.{AgentOffline, HumanControl, NoWorldPage}
import ahc.shared.SharedTypes.Timestamp

import java.time.Instant
import java.util.UUID

class TabSessionsSpec extends munit.FunSuite:
  private val a = ConnectionId(new UUID(0, 1))
  private val b = ConnectionId(new UUID(0, 2))
  private val c = ConnectionId(new UUID(0, 3))
  private val now = Timestamp.fromInstant(Instant.EPOCH)
  private val rules = GameRules.default
  private val (one, firstRole) = TabSessions.connect(AccountTabs.empty, a, ActorKind.Human)
  private val (two, secondRole) = TabSessions.connect(one, b, ActorKind.Human)

  test("T1 first connection pilots; second connection is occupied and both count as present") {
    assertEquals(firstRole, Pilot)
    assertEquals(secondRole, Occupied)
    assertEquals(two.tabs, Vector(Tab(a, Pilot), Tab(b, Occupied)))
    assertEquals(TabSessions.presence(two, ActorKind.Human, None), Presence(ActorKind.Human, 2, None, None))
    assertEquals(TabSessions.connect(two, a, ActorKind.Human), (two, Pilot))
  }

  test("T2 takeover swaps both roles and preserves opening order") {
    val (three, _) = TabSessions.connect(two, c, ActorKind.Human)
    val (next, changed) = TabSessions.takeOver(three, b)
    assertEquals(next.tabs, Vector(Tab(a, Occupied), Tab(b, Pilot), Tab(c, Occupied)))
    assertEquals(changed.length, 2)
    assertEquals(changed.toSet, Set(a -> Occupied, b -> Pilot))
    val (after, notices) = TabSessions.disconnect(next, b, now, rules)
    assertEquals(after.tabs, Vector(Tab(a, Pilot), Tab(c, Occupied)))
    assertEquals(notices, List(a -> Pilot))
  }

  test("T3 takeover by the current pilot changes nothing") {
    val (next, changed) = TabSessions.takeOver(two, a)
    assertEquals(next, two)
    assert(changed.isEmpty)
  }

  test("T4 disconnecting the pilot promotes only the earliest remaining connection") {
    val (three, _) = TabSessions.connect(two, c, ActorKind.Human)
    val (next, changed) = TabSessions.disconnect(three, a, now, rules)
    assertEquals(next, AccountTabs(Vector(Tab(b, Pilot), Tab(c, Occupied)), None))
    assertEquals(changed, List(b -> Pilot))
    val (onlyPilot, notices) = TabSessions.disconnect(next, c, now, rules)
    assertEquals(onlyPilot, AccountTabs(Vector(Tab(b, Pilot)), None))
    assert(notices.isEmpty)
  }

  test("T5 grace starts on the last disconnect and expires exactly at 90 seconds") {
    val (closed, changed) = TabSessions.disconnect(one, a, now, rules)
    assertEquals(closed, AccountTabs(Vector.empty, Some(now.plusSeconds(90))))
    assert(changed.isEmpty)
    assert(!TabSessions.graceExpired(closed, now.plusSeconds(89)))
    assert(TabSessions.graceExpired(closed, now.plusSeconds(90)))
    val (again, _) = TabSessions.disconnect(closed, a, now.plusSeconds(2), rules)
    assertEquals(again, closed)
  }

  test("T6 reconnecting in the grace period clears the deadline and assigns pilot") {
    val (closed, _) = TabSessions.disconnect(one, a, now, rules)
    val (back, role) = TabSessions.connect(closed, b, ActorKind.Human)
    assertEquals(role, Pilot)
    assertEquals(back, AccountTabs(Vector(Tab(b, Pilot)), None))
    assert(!TabSessions.graceExpired(back, now.plusSeconds(100)))
  }

  test("G17 presence combines world delegation and agent activity with tab count and grace") {
    val seen = Some(now.plusSeconds(-4))
    val (closed, _) = TabSessions.disconnect(one, a, now, rules)
    assertEquals(TabSessions.presence(two, ActorKind.Agent, seen), Presence(ActorKind.Agent, 2, None, seen))
    assertEquals(TabSessions.presence(closed, ActorKind.Agent, seen),
      Presence(ActorKind.Agent, 0, Some(now.plusSeconds(rules.presenceGraceSec)), seen))
  }

  test("T7 human control and agent offline always block; a world page or grace prevents NoWorldPage") {
    val (closed, _) = TabSessions.disconnect(one, a, now, rules)
    val liveBlockers = Set(AgentOffline, HumanControl)
    assertEquals(Presence.blockers(TabSessions.presence(one, ActorKind.Human, None), now, rules).toSet, liveBlockers)
    assertEquals(Presence.blockers(TabSessions.presence(closed, ActorKind.Human, None), now.plusSeconds(89), rules).toSet, liveBlockers)
    assertEquals(Presence.blockers(TabSessions.presence(closed, ActorKind.Human, None), now.plusSeconds(90), rules).toSet, liveBlockers + NoWorldPage)
  }

  test("L2 Agent connections are monitors, including reconnects during grace") {
    val (closed, _) = TabSessions.disconnect(one, a, now, rules)
    val (first, firstRole) = TabSessions.connect(closed, b, ActorKind.Agent)
    val (second, secondRole) = TabSessions.connect(first, c, ActorKind.Agent)
    assertEquals(firstRole, Monitor)
    assertEquals(secondRole, Monitor)
    assertEquals(second, AccountTabs(Vector(Tab(b, Monitor), Tab(c, Monitor)), None))
    assertEquals(TabSessions.connect(second, b, ActorKind.Agent), (second, Monitor))
    assertEquals(TabSessions.takeOver(second, c), (second, Nil))
    assertEquals(TabSessions.disconnect(second, b, now, rules),
      (AccountTabs(Vector(Tab(c, Monitor)), None), Nil))
  }

  test("L2 roles follow delegation in opening order and notify only for changes") {
    val (three, _) = TabSessions.connect(two, c, ActorKind.Human)
    val (afterTakeOver, _) = TabSessions.takeOver(three, b)
    val (monitors, agentChanges) = TabSessions.assignRoles(afterTakeOver, ActorKind.Agent)
    assertEquals(monitors.tabs, Vector(Tab(a, Monitor), Tab(b, Monitor), Tab(c, Monitor)))
    assertEquals(agentChanges, List(a -> Monitor, b -> Monitor, c -> Monitor))
    assertEquals(TabSessions.assignRoles(monitors, ActorKind.Agent), (monitors, Nil))

    val mixed = afterTakeOver.copy(tabs = afterTakeOver.tabs.updated(1, Tab(b, Monitor)))
    assertEquals(TabSessions.assignRoles(mixed, ActorKind.Agent), (monitors, List(a -> Monitor, c -> Monitor)))

    val (human, humanChanges) = TabSessions.assignRoles(monitors, ActorKind.Human)
    assertEquals(human, three)
    assertEquals(humanChanges, List(a -> Pilot, b -> Occupied, c -> Occupied))
    assertEquals(TabSessions.assignRoles(human, ActorKind.Human), (human, Nil))
    assertEquals(TabSessions.assignRoles(afterTakeOver, ActorKind.Human), (three, List(a -> Pilot, b -> Occupied)))
  }

  test("L2 assigning roles preserves an empty account's grace deadline") {
    val (closed, _) = TabSessions.disconnect(one, a, now, rules)
    assertEquals(TabSessions.assignRoles(closed, ActorKind.Agent), (closed, Nil))
    assertEquals(TabSessions.assignRoles(closed, ActorKind.Human), (closed, Nil))
  }

  test("059 home remains Monitor through Pilot takeover, disconnect, and both delegation changes") {
    val (home, role) = TabSessions.connect(AccountTabs.empty, a, ActorKind.Human, home = true)
    val (one, pilot) = TabSessions.connect(home, b, ActorKind.Human)
    val (two, occupied) = TabSessions.connect(one, c, ActorKind.Human)
    assertEquals((role, pilot, occupied), (Monitor, Pilot, Occupied))
    assertEquals(TabSessions.takeOver(two, a), (two, Nil))
    val (swapped, _) = TabSessions.takeOver(two, c)
    val (remaining, changes) = TabSessions.disconnect(swapped, c, now, rules)
    assertEquals(remaining, one)
    assertEquals(changes, List(b -> Pilot))
    val (agent, _) = TabSessions.assignRoles(remaining, ActorKind.Agent, Set(a))
    assertEquals(agent.tabs.map(_.role), Vector(Monitor, Monitor))
    assertEquals(TabSessions.assignRoles(agent, ActorKind.Human, Set(a))._1, one)
    assertEquals(TabSessions.disconnect(one, b, now, rules), (home, Nil))
    assertEquals(TabSessions.presence(home, ActorKind.Agent, Some(now)).worldPages, 1)
  }
