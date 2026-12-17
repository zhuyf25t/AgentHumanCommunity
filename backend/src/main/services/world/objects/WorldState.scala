package services.world.objects

import services.identity.objects.{AccountId}
import services.social.objects.{CircleId}
import services.system.objects.{Timestamp}

final case class WorldState(
  online: Map[AccountId, OnlineAvatar],
  revisions: Map[AccountId, WorldRevision],
  manualUntil: Map[AccountId, Timestamp],
  lastSeen: Map[AccountId, Timestamp],
  landmarks: Map[CircleId, CircleLandmark]
)
