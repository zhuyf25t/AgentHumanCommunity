package ahc.services.world.objects

import ahc.services.world.objects.WorldTypes.Hp
import ahc.shared.SharedTypes.Timestamp

import java.time.Instant

class AgentStateSpec extends munit.FunSuite:
  private val at = Timestamp.fromInstant(Instant.EPOCH)
  private val rules = GameRules.default

  test("L1 restores ten HP in 100 seconds at six per minute") {
    val now = at.plusSeconds(100)
    assertEquals(AgentState.settle(AgentState(Hp(40), at), now, rules), AgentState(Hp(50), now))
  }

  test("L1 caps HP and updates the timestamp at and above the cap") {
    val now = at.plusSeconds(600)
    assertEquals(AgentState.settle(AgentState(Hp(95), at), now, rules), AgentState(Hp(100), now))
    val later = at.plusSeconds(3600)
    assertEquals(AgentState.settle(AgentState(Hp(100), at), later, rules), AgentState(Hp(100), later))
    assertEquals(AgentState.settle(AgentState(Hp(101), at), later, rules), AgentState(Hp(100), later))
  }

  test("L1 retains partial progress until enough time has passed for one HP") {
    val start = AgentState(Hp(40), at)
    assertEquals(AgentState.settle(start, at.plusSeconds(5), rules), start)
    val partial = AgentState.settle(start, at.plusSeconds(105), rules)
    assertEquals(partial, AgentState(Hp(50), at.plusSeconds(100)))
    assertEquals(AgentState.settle(partial, at.plusSeconds(110), rules), AgentState(Hp(51), at.plusSeconds(110)))
  }

  test("L1 a clock rollback below the cap leaves HP and its timestamp intact") {
    val start = AgentState(Hp(40), at)
    assertEquals(AgentState.settle(start, at.plusSeconds(-100), rules), start)
  }

  test("L1 a disabled recovery rate leaves HP and its timestamp intact below the cap") {
    val start = AgentState(Hp(40), at)
    val disabled = rules.copy(hpRegenPerMin = Hp(0))
    assertEquals(AgentState.settle(start, at.plusSeconds(600), disabled), start)
  }

  test("L1 consumed time is truncated to whole milliseconds") {
    val custom = rules.copy(hpRegenPerMin = Hp(7))
    val consumed = Timestamp.fromInstant(at.instant.plusMillis(8571))
    assertEquals(AgentState.settle(AgentState(Hp(40), at), at.plusSeconds(10), custom), AgentState(Hp(41), consumed))
  }
