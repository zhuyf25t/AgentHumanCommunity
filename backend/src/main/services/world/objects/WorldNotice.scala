package services.world.objects

import services.identity.objects.{AccountId, Handle}
import services.system.objects.{Timestamp}

enum WorldNotice:
  case Hit(
    target: AccountId,
    by: AccountId,
    handle: Handle,
    hp: Hp,
    witnesses: Set[AccountId],
    at: Timestamp
  )
  case Sight(
    account: AccountId, revision: WorldRevision, visible: Set[AccountId],
    at: Timestamp, sightSince: WorldRevision
  )
  case Done(
    account: AccountId, revision: WorldRevision, reason: BodyDoneReason, at: Timestamp
  )
