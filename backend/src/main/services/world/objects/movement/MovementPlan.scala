package services.world.objects

import services.system.objects.{Timestamp}

enum MovementPlan:
  case Idle
  case Manual(queue: List[WalkInput])
  case RouteTo(target: Tile, path: List[Tile])
  case AwaitInput(until: Timestamp)
