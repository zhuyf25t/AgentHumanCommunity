package ahc.services.world.objects

import ahc.shared.SharedTypes.Timestamp
import java.time.Duration
import scala.annotation.tailrec

final case class MoveAllowance(tiles: Double, at: Timestamp) // [FROZEN]

enum StepVerdict: // [FROZEN]
  case Accepted(to: Pos, walked: Double)
  case Rejected(reason: StepRejection)

enum StepRejection: // [FROZEN]
  case TooFast, Blocked

object Movement: // [FROZEN]
  val sampleSpacing: Double = 0.25

  def capacity(rules: GameRules): Double = rules.walkSpeedTilesPerSec * 1.2

  def fresh(now: Timestamp, rules: GameRules): MoveAllowance =
    MoveAllowance(capacity(rules), now)

  def refill(allowance: MoveAllowance, now: Timestamp, rules: GameRules): MoveAllowance =
    if now.isBefore(allowance.at) then allowance
    else
      val seconds = Duration.between(allowance.at.instant, now.instant).toMillis / 1000.0
      val rate = capacity(rules)
      MoveAllowance(math.min(rate, allowance.tiles + seconds * rate), now)

  def segmentClear(from: Pos, to: Pos, walkable: Tile => Boolean): Boolean =
    // Reject positions outside Tile's integer range before floor(...).toInt could saturate.
    def validAxis(value: Double): Boolean = value >= Int.MinValue && value < Int.MaxValue.toDouble + 1
    def valid(pos: Pos): Boolean = validAxis(pos.x) && validAxis(pos.y)

    val length = from.distanceTo(to)
    @tailrec
    def sample(offset: Double): Boolean =
      if offset >= length then true
      else
        val fraction = offset / length
        val point = Pos(from.x + (to.x - from.x) * fraction, from.y + (to.y - from.y) * fraction)
        if walkable(point.tile) then sample(offset + sampleSpacing) else false

    valid(from) && valid(to) && walkable(from.tile) && walkable(to.tile) && sample(sampleSpacing)

  def checkStep(from: Pos, to: Pos, allowance: MoveAllowance, now: Timestamp, rules: GameRules,
                walkable: Tile => Boolean): (StepVerdict, MoveAllowance) =
    val available = refill(allowance, now, rules)
    val walked = from.distanceTo(to)
    if !segmentClear(from, to, walkable) then (StepVerdict.Rejected(StepRejection.Blocked), available)
    else if walked > available.tiles then (StepVerdict.Rejected(StepRejection.TooFast), available)
    else (StepVerdict.Accepted(to, walked), available.copy(tiles = available.tiles - walked))
