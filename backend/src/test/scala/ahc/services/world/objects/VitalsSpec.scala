package ahc.services.world.objects

import ahc.shared.CommandError.NotEnoughMp
import ahc.shared.SharedTypes.{Mp, Timestamp}
import java.time.Instant

class VitalsSpec extends munit.FunSuite:
  private val rules = GameRules.default
  private val start = Timestamp.fromInstant(Instant.EPOCH)

  test("V1 regeneration includes fractional seconds") {
    val now = Timestamp.fromInstant(start.instant.plusMillis(2500))
    assertEquals(Vitals.regenMp(Mp(10), start, now, rules), Mp(20))
  }

  test("V2 regeneration stops at maximum MP") {
    assertEquals(Vitals.regenMp(Mp(95), start, start.plusSeconds(10), rules), Mp(100))
  }

  test("V3 an earlier timestamp preserves MP") {
    assertEquals(Vitals.regenMp(Mp(10), start, start.plusSeconds(-1), rules), Mp(10))
  }

  test("V4 walking with insufficient MP drains the balance to zero") {
    assertEquals(Vitals.chargeWalk(Mp(1), 4.0, rules), Mp.zero)
  }

  test("V5 walking charges the actual distance") {
    assertEquals(Vitals.chargeWalk(Mp(10), 4.0, rules), Mp(8))
    assertEquals(Vitals.chargeWalk(Mp(10), 0.5, rules), Mp(9.75))
    assertEquals(Vitals.chargeWalk(Mp(10), -4.0, rules), Mp(10))
  }

  test("V6 teleport cost uses the distance to the destination tile center") {
    assertEquals(Vitals.teleportCost(Pos(0.5, 0.5), Tile(30, 40), rules), Mp(25))
  }

  test("V7 teleport cost stops at the configured ceiling") {
    val costly = rules.copy(teleportCostPerTile = Mp(1))
    assertEquals(Vitals.teleportCost(Pos(0, 0), Tile(99, 74), costly), Mp(60))
  }

  test("V8 spending requires sufficient MP and permits an exact balance") {
    assertEquals(Vitals.spend(Mp(5), Mp(8)), Left(NotEnoughMp(Mp(8), Mp(5))))
    assertEquals(Vitals.spend(Mp(8), Mp(8)), Right(Mp.zero))
    assertEquals(Vitals.spend(Mp(10), Mp(8)), Right(Mp(2)))
    assertEquals(Vitals.spend(Mp.zero, Mp.zero), Right(Mp.zero))
  }
