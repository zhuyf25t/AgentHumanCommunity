package ahc.services.world.objects

import ahc.shared.SharedTypes.Timestamp
import java.time.Instant
import munit.FunSuite

class MovementSpec extends FunSuite:
  import Movement.*
  import StepRejection.*
  import StepVerdict.*

  private val rules = GameRules.default
  private def time(ms: Long): Timestamp = Timestamp.fromInstant(Instant.ofEpochMilli(ms))
  private val start = Pos(10.5, 10.5)
  private val open: Tile => Boolean = _ => true
  private val wall: Tile => Boolean = _.x != 11

  test("M1 a two-tile step leaves one tile of allowance") {
    val now = time(0)
    val to = Pos(12.5, 10.5)
    assertEquals(fresh(now, rules), MoveAllowance(3.0, now))
    val (verdict, remaining) = checkStep(start, to, fresh(now, rules), now, rules, open)
    assertEquals(verdict, Accepted(to, 2.0))
    assertEquals(remaining, MoveAllowance(1.0, now))
  }

  test("M2 a 3.5-tile step is too fast and leaves the full bucket") {
    val full = fresh(time(0), rules)
    val (verdict, remaining) = checkStep(start, Pos(14.0, 10.5), full, time(0), rules, open)
    assertEquals(verdict, Rejected(TooFast))
    assertEquals(remaining, full)
  }

  test("M3 400ms refills an empty bucket by 1.2 tiles before spending one") {
    val empty = MoveAllowance(0, time(0))
    val to = Pos(11.5, 10.5)
    val (verdict, remaining) = checkStep(start, to, empty, time(400), rules, open)
    assertEquals(verdict, Accepted(to, 1.0))
    assertEqualsDouble(remaining.tiles, 0.2, 1e-12)
    assertEquals(remaining.at, time(400))
  }

  test("M4 ten steps at walking speed tolerate alternating 50ms and 150ms intervals") {
    var pos = start
    var allowance = fresh(time(0), rules)
    var elapsed = 0L
    for step <- 1 to 10 do
      val interval = if step % 2 == 1 then 50L else 150L
      elapsed += interval
      val distance = rules.walkSpeedTilesPerSec * interval / 1000
      val to = Pos(pos.x + distance, pos.y)
      val (verdict, remaining) = checkStep(pos, to, allowance, time(elapsed), rules, open)
      assertEquals(verdict, Accepted(to, distance))
      pos = to
      allowance = remaining
  }

  test("M5 sustained five tiles per second is repeatedly rejected within three seconds") {
    var pos = start
    var allowance = fresh(time(0), rules)
    val rejected = List.newBuilder[Int]
    for step <- 1 to 30 do
      val to = Pos(pos.x + 0.5, pos.y)
      val (verdict, remaining) = checkStep(pos, to, allowance, time(step * 100L), rules, open)
      verdict match
        case Accepted(next, _) => pos = next
        case Rejected(TooFast) => rejected += step
        case other => fail(s"unexpected verdict: $other")
      allowance = remaining
    val steps = rejected.result()
    assert(steps.nonEmpty && steps.head * 100 < 2000)
    assert(steps.exists(_ > 20))
    println(s"M5: first TooFast at step ${steps.head}; rejected steps ${steps.mkString(", ")}")
  }

  test("M6 a walkable endpoint beyond a one-tile wall is blocked") {
    val full = fresh(time(0), rules)
    val (verdict, remaining) = checkStep(start, Pos(12.5, 10.5), full, time(500), rules, wall)
    assertEquals(verdict, Rejected(Blocked))
    assertEquals(remaining, MoveAllowance(3.0, time(500)))
  }

  test("M7 a negative endpoint is outside the map even for a sub-sample step") {
    val (verdict, _) = checkStep(Pos(0.05, 0.5), Pos(-0.05, 0.5), fresh(time(0), rules),
      time(0), rules, tile => tile.x >= 0 && tile.y >= 0)
    assertEquals(verdict, Rejected(Blocked))
  }

  test("M8 a wall takes precedence over excess speed") {
    val allowance = MoveAllowance(0, time(0))
    val (verdict, remaining) = checkStep(start, Pos(15, 10.5), allowance, time(1000), rules, wall)
    assertEquals(verdict, Rejected(Blocked))
    assertEquals(remaining, MoveAllowance(3.0, time(1000)))
  }

  test("refill leaves the balance and timestamp alone when time moves backwards") {
    val allowance = MoveAllowance(1.0, time(500))
    assertEquals(refill(allowance, time(200), rules), allowance)
  }

  test("segmentClear checks the start and rejects positions without a representable tile") {
    assert(!segmentClear(Pos(11.95, 10.5), Pos(12.05, 10.5), wall))
    for invalid <- List(Double.NaN, Double.PositiveInfinity, Double.NegativeInfinity, Double.MaxValue) do
      assert(!segmentClear(start, Pos(invalid, 10.5), open))
  }
