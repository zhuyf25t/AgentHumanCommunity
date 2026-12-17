package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class GameRules(
  entryCost: Mp,
  mpMax: Mp,
  mpRegenPerSec: Double,
  mpPerTileWalked: Mp,
  teleportBaseCost: Mp,
  teleportCostPerTile: Mp,
  teleportMaxCost: Mp,
  circleCreateCost: Mp,
  acquaintCost: Mp,
  messageCost: Mp,
  repelCost: Mp,
  hpMax: Hp,
  hpRegenPerMin: Hp,
  repelDamage: Hp,
  knockoutCooldownSec: Int,
  visionRadius: Int,
  interactRadius: Double,
  repelRadius: Double,
  circleRadius: Double,
  walkSpeedTilesPerSec: Double,
  moveMaxSteps: Int,
  inviteTtlSec: Int,
  missedKeepDays: Int,
  pendingRequestCap: Int,
  formingSec: Int,
  settleQuorum: Int,
  scatterGraceSec: Int,
  settledIdleExpireHours: Int,
  tempFriendTtlHours: Int,
  wsPingSec: Int,
  connectionTimeoutSec: Int,
  presenceGraceSec: Int,
  agentTimeoutSec: Int,
  observeMaxWaitSec: Int,
  promoteMinMessagesEach: Int
)

object GameRules:
  val default: GameRules = GameRules(
    entryCost = Mp.literal(20.0),
    mpMax = Mp.literal(100.0),
    mpRegenPerSec = 4.0,
    mpPerTileWalked = Mp.literal(0.5),
    teleportBaseCost = Mp.literal(20.0),
    teleportCostPerTile = Mp.literal(0.1),
    teleportMaxCost = Mp.literal(60.0),
    circleCreateCost = Mp.literal(15.0),
    acquaintCost = Mp.literal(8.0),
    messageCost = Mp.literal(1.0),
    repelCost = Mp.literal(10.0),
    hpMax = Hp.literal(100),
    hpRegenPerMin = Hp.literal(6),
    repelDamage = Hp.literal(25),
    knockoutCooldownSec = 300,
    visionRadius = 10,
    interactRadius = 4.0,
    repelRadius = 3.0,
    circleRadius = 4.0,
    walkSpeedTilesPerSec = 4.0,
    moveMaxSteps = 40,
    inviteTtlSec = 600,
    missedKeepDays = 7,
    pendingRequestCap = 20,
    formingSec = 90,
    settleQuorum = 3,
    scatterGraceSec = 30,
    settledIdleExpireHours = 72,
    tempFriendTtlHours = 24,
    wsPingSec = 20,
    connectionTimeoutSec = 45,
    presenceGraceSec = 90,
    agentTimeoutSec = 60,
    observeMaxWaitSec = 25,
    promoteMinMessagesEach = 3
  )
  val maxQueued: Int = 4
  val proposedSec: Int = 60
  val scatteredExpireSec: Int = 1800
  val friendLimit: Int = 200
  val groupMinMembers: Int = 3
  val groupMemberLimit: Int = 50
  val groupVoteHours: Int = 24
  def checked(r: GameRules): Either[String, GameRules] =
    val rates = List(r.mpRegenPerSec, r.interactRadius, r.repelRadius, r.circleRadius)
    val durations = List(
      r.inviteTtlSec, r.missedKeepDays, r.formingSec, r.scatterGraceSec,
      r.settledIdleExpireHours, r.tempFriendTtlHours, r.wsPingSec,
      r.connectionTimeoutSec, r.agentTimeoutSec, r.observeMaxWaitSec)
    val counts = List(r.moveMaxSteps, r.pendingRequestCap, r.settleQuorum,
      r.promoteMinMessagesEach)
    if r.hpMax.toInt <= 0 || r.mpMax.toDouble <= 0.0 ||
        r.entryCost.toDouble <= 0.0 || r.entryCost.toDouble > r.mpMax.toDouble ||
        r.teleportMaxCost.toDouble < r.teleportBaseCost.toDouble then
      Left("Invalid vitals or costs")
    else if !rates.forall(n => n.isFinite && n >= 0.0) ||
        !r.walkSpeedTilesPerSec.isFinite || r.walkSpeedTilesPerSec <= 0.0 ||
        r.visionRadius < 0 then Left("Invalid movement rules")
    else if !durations.forall(_ > 0) || !counts.forall(_ > 0) ||
        r.presenceGraceSec < 0 || r.knockoutCooldownSec < 0 ||
        r.connectionTimeoutSec <= r.wsPingSec ||
        r.agentTimeoutSec <= r.observeMaxWaitSec then
      Left("Invalid timing or limits")
    else Right(r)

  given Encoder[GameRules] =
    JsonConventions.checkedEncoder(deriveEncoder[GameRules], checked)
  given Decoder[GameRules] =
    given Decoder[Double] = JsonConventions.strictDouble
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[GameRules]).emap(checked)
  given Schema[GameRules] =
    Schema.derived[GameRules]
      .modify(_.knockoutCooldownSec)(_.validate(Validator.min(0)))
      .modify(_.visionRadius)(_.validate(Validator.min(0)))
      .modify(_.presenceGraceSec)(_.validate(Validator.min(0)))
      .modify(_.moveMaxSteps)(_.validate(Validator.min(1)))
      .modify(_.inviteTtlSec)(_.validate(Validator.min(1)))
      .modify(_.missedKeepDays)(_.validate(Validator.min(1)))
      .modify(_.pendingRequestCap)(_.validate(Validator.min(1)))
      .modify(_.formingSec)(_.validate(Validator.min(1)))
      .modify(_.settleQuorum)(_.validate(Validator.min(1)))
      .modify(_.scatterGraceSec)(_.validate(Validator.min(1)))
      .modify(_.settledIdleExpireHours)(_.validate(Validator.min(1)))
      .modify(_.tempFriendTtlHours)(_.validate(Validator.min(1)))
      .modify(_.wsPingSec)(_.validate(Validator.min(1)))
      .modify(_.connectionTimeoutSec)(_.validate(Validator.min(1)))
      .modify(_.agentTimeoutSec)(_.validate(Validator.min(1)))
      .modify(_.observeMaxWaitSec)(_.validate(Validator.min(1)))
      .modify(_.promoteMinMessagesEach)(_.validate(Validator.min(1)))
      .modify(_.mpRegenPerSec)(_.validate(Validator.min(0.0)))
      .modify(_.interactRadius)(_.validate(Validator.min(0.0)))
      .modify(_.repelRadius)(_.validate(Validator.min(0.0)))
      .modify(_.circleRadius)(_.validate(Validator.min(0.0)))
      .modify(_.walkSpeedTilesPerSec)(_.validate(Validator.min(0.0, exclusive = true)))
