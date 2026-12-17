package services.world.utils

import services.system.objects.{CommandError, Timestamp}
import services.world.objects.*

private[world] object Vitals:
  private[world] def regenMp(
    mp: Mp, since: Timestamp, now: Timestamp, rules: GameRules
  ): (Mp, Timestamp) =
    if now.isBefore(since) then (mp, since)
    else
      val elapsed = now.toInstant.toEpochMilli - since.toInstant.toEpochMilli
      val recovered = elapsed.toDouble * rules.mpRegenPerSec / 1000.0
      (balance(math.min(rules.mpMax.toDouble, mp.toDouble + recovered)), now)

  private[world] def regenHp(
    hp: Hp, since: Timestamp, now: Timestamp, rules: GameRules
  ): (Hp, Timestamp) =
    val rate = rules.hpRegenPerMin.toInt
    if now.isBefore(since) then (hp, since)
    else if hp.toInt >= rules.hpMax.toInt then (rules.hpMax, now)
    else if rate == 0 then (hp, since)
    else
      val elapsed = BigInt(now.toInstant.toEpochMilli) - since.toInstant.toEpochMilli
      val earned = elapsed * rate / 60000
      if earned >= rules.hpMax.toInt - hp.toInt then (rules.hpMax, now)
      else
        // Advance to the first whole millisecond at which these points were earned.
        // Otherwise a fast configured rate could credit the same millisecond twice.
        val consumed = ((earned * 60000 + rate - 1) / rate).toLong
        (health(hp.toInt + earned.toInt), since.plusMillis(consumed))

  private[world] def settle(a: OnlineAvatar, now: Timestamp, rules: GameRules): OnlineAvatar =
    val s = a.state
    val (mp, mpAt) = regenMp(s.mp, s.mpAt, now, rules)
    a.copy(
      state = s.copy(mp = mp, mpAt = mpAt, socialCooldownUntil = s.socialCooldownUntil.filter(now.isBefore)),
      agent = a.agent.map { old =>
        val (hp, hpAt) = regenHp(old.hp, old.hpAt, now, rules)
        old.copy(hp = hp, hpAt = hpAt)
      }
    )

  private[world] def restore(record: AvatarRecord, now: Timestamp, rules: GameRules): AvatarRecord =
    val (mp, mpAt) = regenMp(record.mp, record.mpAt, now, rules)
    val (hp, hpAt) = regenHp(record.hp, record.hpAt, now, rules)
    record.copy(mp = mp, mpAt = mpAt, hp = hp, hpAt = hpAt,
      socialCooldownUntil = record.socialCooldownUntil.filter(now.isBefore))

  private[world] def chargeWalk(mp: Mp, tiles: Int, rules: GameRules): Mp =
    balance(math.max(0.0, mp.toDouble - math.max(0, tiles) * rules.mpPerTileWalked.toDouble))

  private[world] def teleportCost(from: Tile, requested: Tile, rules: GameRules): Mp =
    balance(math.min(rules.teleportMaxCost.toDouble,
      rules.teleportBaseCost.toDouble + TerrainGrid.distance(from, requested) * rules.teleportCostPerTile.toDouble))

  private[world] def spend(mp: Mp, cost: Mp): Either[CommandError, Mp] =
    Either.cond(mp.toDouble >= cost.toDouble,
      balance(mp.toDouble - cost.toDouble), CommandError.NotEnoughMp(cost, mp))

  private[world] def health(value: Int): Hp =
    Hp.parse(value).fold(reason => throw new IllegalArgumentException(reason), identity)

  private def balance(value: Double): Mp =
    Mp.parse(value).fold(reason => throw new IllegalArgumentException(reason), identity)
