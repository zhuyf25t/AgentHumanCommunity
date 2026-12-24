package services.world.objects

import services.identity.objects.{AccountId}
import services.social.objects.{CircleId}
import services.system.objects.{Timestamp}

/** 一份已提交的在场状态。账号退回总图后仍可能需要校验指令、处理接管或心跳。 */
final case class WorldState(
  online: Map[AccountId, OnlineAvatar],       // 当前在场的角色
  revisions: Map[AccountId, AvatarRevision],   // 各自有效的操作版本
  manualUntil: Map[AccountId, Timestamp],     // 临时接管到期时刻
  lastSeen: Map[AccountId, Timestamp],        // Agent 最近有效活动
  landmarks: Map[CircleId, CircleLandmark]    // 身体动作可用的圈心
)
