package ahc.services.realtime.objects

import ahc.services.identity.objects.ActorKind
import ahc.services.realtime.objects.RealtimeTypes.ConnectionId
import ahc.services.realtime.objects.TabRole.{Occupied, Pilot}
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
  private val (one, firstRole) = TabSessions.connect(AccountTabs.empty, a)
  private val (two, secondRole) = TabSessions.connect(one, b)

  test("T1 first connection pilots; second connection is occupied and both count as present") {
    assertEquals(firstRole, Pilot)
    assertEquals(secondRole, Occupied)
    assertEquals(two.tabs, Vector(Tab(a, Pilot), Tab(b, Occupied)))
    assertEquals(TabSessions.presence(two, ActorKind.Human, None), Presence(ActorKind.Human, 2, None, None))
    assertEquals(TabSessions.connect(two, a), (two, Pilot))
  }

  test("T2 takeover swaps both roles and preserves opening order") {
    val (three, _) = TabSessions.connect(two, c)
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
    val (three, _) = TabSessions.connect(two, c)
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
    val (back, role) = TabSessions.connect(closed, b)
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
