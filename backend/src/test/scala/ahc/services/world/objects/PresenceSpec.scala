package ahc.services.world.objects

import ahc.services.identity.objects.ActorKind.{Agent, Human}
import ahc.shared.Blocker.*
import ahc.shared.SharedTypes.Timestamp
import java.time.Instant

class PresenceSpec extends munit.FunSuite:
  private val now = Timestamp.fromInstant(Instant.parse("2026-01-02T00:10:00Z"))
  private val recent = Some(now.plusSeconds(-5))

  List(
    ("present", Presence(Agent, 1, None, recent), Nil),
    ("grace active", Presence(Agent, 0, Some(now.plusSeconds(30)), recent), Nil),
    ("grace expired", Presence(Agent, 0, Some(now.plusSeconds(-1)), recent), List(NoWorldPage)),
    ("no page", Presence(Agent, 0, None, recent), List(NoWorldPage)),
    ("never online", Presence(Agent, 1, None, None), List(AgentOffline)),
    ("timeout boundary", Presence(Agent, 1, None, Some(now.plusSeconds(-60))), List(AgentOffline)),
    ("before timeout", Presence(Agent, 1, None, Some(now.plusSeconds(-59))), Nil),
    ("human control", Presence(Human, 1, None, recent), List(HumanControl)),
    ("all blockers", Presence(Human, 0, None, None), List(NoWorldPage, AgentOffline, HumanControl))
  ).foreach { (name, presence, expected) =>
    test(name) { assertEquals(Presence.blockers(presence, now, GameRules.default), expected) }
  }
