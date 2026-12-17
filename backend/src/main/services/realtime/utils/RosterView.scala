package services.realtime.utils

import services.world.objects.{AvatarView, Tile}

private[realtime] object RosterView:
  private[realtime] def visible(
    viewer: AvatarView, tiles: Set[Tile], avatars: List[AvatarView]
  ): List[AvatarView] =
    avatars.filter(a => a.accountId != viewer.accountId &&
      a.location.scene == viewer.location.scene && tiles.contains(a.location.tile))
