package services.world.objects

import services.system.objects.Timestamp

/** 手动行走和自动寻路都必须携带正在走的一步，静止和等待则没有这一步。 */
enum MovementPlan:
  case Idle
  case AwaitInput(until: Timestamp)
  case Manual(step: Stride, queue: List[WalkInput])
  case RouteTo(step: Stride, target: Tile, remaining: List[Tile])
