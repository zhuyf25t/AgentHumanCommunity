package services.world.utils

import services.identity.objects.AccountId
import services.world.objects.{LandingClaim, Location, OnlineAvatar, SceneId, Tile, WalkGrid, WorldState}

private[world] object Occupancy:
  private[world] def reserved(avatar: OnlineAvatar): Set[Location] =
    val state = avatar.state
    val origin = Location(state.scene, state.position.protectedTile)
    state.movement.stride match
      case Some(step) if step.claim == LandingClaim.Reserved =>
        Set(origin, Location(state.scene, step.to))
      case _ => Set(origin)

  /** Pending excludes reservations by this account, not by tile. Another
    * transaction can hold a location even when its occupant is moving out.
    */
  private[world] def taken(
    state: WorldState, account: AccountId, scene: SceneId, pending: Set[Location]
  ): Set[Tile] =
    val other = state.online.iterator.collect {
      case (id, avatar) if id != account && avatar.state.scene == scene => avatar
    }
    (other.flatMap(reserved) ++ pending.iterator)
      .filter(_.scene == scene).map(_.tile).toSet

  private[world] def nearestFree(
    grid: WalkGrid, preferred: Tile, taken: Set[Tile]
  ): Option[Tile] =
    def free(t: Tile): Boolean = TerrainGrid.walkable(grid, t) && !taken(t)
    if free(preferred) then Some(preferred)
    else
      val candidates = for
        y <- Iterator.range(0, grid.height)
        x <- Iterator.range(0, grid.width)
        t = Tile(x, y)
        if free(t)
      yield t
      candidates.minByOption(t => (TerrainGrid.distance(t, preferred), t.y, t.x))
