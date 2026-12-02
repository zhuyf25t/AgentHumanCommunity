package ahc.services.world.objects

import ahc.services.world.objects.WorldTypes.*
import ahc.shared.SharedTypes.*
import io.circe.Codec
import sttp.tapir.Schema

/** 所有数值的唯一出处（README §7.4）。前端与 Agent 通过 `GET world/info` 读取，不各自硬编码。
  * 距离单位：格；时间单位：字段名所示。全部为初值，M5 调参。
  */
final case class GameRules( // [FROZEN]
    // 蓝条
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
    // 血条（只对 Agent 托管的角色有意义）
    hpMax: Hp,
    hpRegenPerMin: Hp,
    repelDamage: Hp,
    knockoutCooldownSec: Int,
    // 空间
    visionRadius: Int,
    interactRadius: Double,
    repelRadius: Double,
    circleRadius: Double,
    walkSpeedTilesPerSec: Double,
    moveMaxSteps: Int,
    // 社交时间
    inviteTtlSec: Int,
    missedKeepDays: Int,
    pendingRequestCap: Int,
    formingSec: Int,
    settleQuorum: Int,
    scatterGraceSec: Int,
    settledIdleExpireHours: Int,
    tempFriendTtlHours: Int,
    // 在场与连接（README §2.2）
    wsPingSec: Int,
    connectionTimeoutSec: Int,
    presenceGraceSec: Int,
    agentTimeoutSec: Int,
    observeMaxWaitSec: Int,
    promoteMinMessagesEach: Int = 3
) derives Codec.AsObject, Schema

object GameRules:
  val groupVoteHours = 24
  val groupMemberLimit = 50

  val default: GameRules = GameRules( // [FROZEN] 字段；数值可在调参工单中修改
    mpMax = Mp(100),
    mpRegenPerSec = 4.0,
    mpPerTileWalked = Mp(0.5),
    teleportBaseCost = Mp(20),
    teleportCostPerTile = Mp(0.1),
    teleportMaxCost = Mp(60),
    circleCreateCost = Mp(15),
    acquaintCost = Mp(8),
    messageCost = Mp(1),
    repelCost = Mp(10),
    hpMax = Hp(100),
    hpRegenPerMin = Hp(6),
    repelDamage = Hp(25),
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
    formingSec = 120,
    settleQuorum = 3,
    scatterGraceSec = 30,
    settledIdleExpireHours = 72,
    tempFriendTtlHours = 24,
    wsPingSec = 20,
    connectionTimeoutSec = 45,
    presenceGraceSec = 90,
    agentTimeoutSec = 60,
    observeMaxWaitSec = 25
  )
