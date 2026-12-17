package services.community.utils

import services.community.objects.{Crowd, CrowdMap}
import services.identity.objects.AccountId
import services.world.objects.{AvatarView, MapMeta, Tile}

private[community] object CrowdCells:
  private val side = 8

  private[community] def visible(
      avatars: List[AvatarView], map: MapMeta, hidden: Set[AccountId]
  ): List[Crowd] =
    val tiles = avatars.collect {
      case avatar if avatar.location.scene == map.scene && !hidden.contains(avatar.accountId) =>
        avatar.location.tile
    }
    summarize(tiles, map.width, map.height)

  private[community] def summarize(
      tiles: List[Tile], width: Int, height: Int
  ): List[Crowd] =
    tiles.groupBy(t => (t.x / side, t.y / side)).iterator.map { case ((x, y), members) =>
      val count = members.size
      val center =
        if count == 1 then
          Tile(math.min(x * side + side / 2, width - 1), math.min(y * side + side / 2, height - 1))
        else
          val meanX = members.iterator.map(_.x.toLong).sum.toDouble / count
          val meanY = members.iterator.map(_.y.toLong).sum.toDouble / count
          Tile(math.round(meanX).toInt, math.round(meanY).toInt)
      Crowd(center, count)
    }.toList.sortBy(c => (-c.count, c.center.x, c.center.y)).take(CrowdMap.limit)
