package services.world.objects

import services.system.objects.{Timestamp}

enum Roaming:
  case Choosing(visited: Vector[Tile] = Vector.empty)
  case Wandering(visited: Vector[Tile], goal: Tile)
  case Waiting(visited: Vector[Tile], until: Timestamp)
