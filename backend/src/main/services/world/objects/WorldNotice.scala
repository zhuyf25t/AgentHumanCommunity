package services.world.objects

import services.identity.objects.{AccountId, Handle}
import services.system.objects.{Timestamp}

/** 仅在进程内传给 Agent。击退前确定可见者，避免目标离场后丢失当时的目击范围。 */
enum WorldNotice:
  case Hit(
    target: AccountId,
    by: AccountId,
    handle: Handle,
    hp: Hp,
    visibleTo: Set[AccountId],
    at: Timestamp
  )
  case Sight(
    account: AccountId, revision: AvatarRevision, visible: Set[AccountId],
    at: Timestamp, sightSince: AvatarRevision
  )
  case Done(
    account: AccountId, revision: AvatarRevision, reason: BodyDoneReason, at: Timestamp
  )
