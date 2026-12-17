package services.world.objects


enum OccupantPosition:
  case Standing(tile: Tile)
  case Passing(tile: Tile, lastFree: Tile)

  def currentTile: Tile = this match
    case Standing(tile)   => tile
    case Passing(tile, _) => tile

  def protectedTile: Tile = this match
    case Standing(tile)       => tile
    case Passing(_, lastFree) => lastFree
