package ahc.services.world.objects

import ahc.shared.CommandError
import ahc.shared.SharedTypes.{Mp, Timestamp}
import java.time.Duration

object Vitals: // [FROZEN]
  def regenMp(mp: Mp, since: Timestamp, now: Timestamp, rules: GameRules): Mp =
    if now.isBefore(since) then mp
    else
      val seconds = Duration.between(since.instant, now.instant).toMillis / 1000.0
      (mp + Mp(rules.mpRegenPerSec * seconds)).min(rules.mpMax)

  def chargeWalk(mp: Mp, tilesWalked: Double, rules: GameRules): Mp =
    val cost = rules.mpPerTileWalked * math.max(0.0, tilesWalked)
    (mp - cost).max(Mp.zero)

  def teleportCost(from: Pos, to: Tile, rules: GameRules): Mp =
    val distanceCost = rules.teleportCostPerTile * from.distanceTo(to.center)
    (rules.teleportBaseCost + distanceCost).min(rules.teleportMaxCost)

  def spend(mp: Mp, cost: Mp): Either[CommandError, Mp] =
    if mp >= cost then Right(mp - cost)
    else Left(CommandError.NotEnoughMp(required = cost, current = mp))
