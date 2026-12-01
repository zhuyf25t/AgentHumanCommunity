package ahc.services.agent.objects

import ahc.services.social.objects.{Circle, CirclePhase}
import ahc.services.world.objects.{AvatarView, Controller, GameRules, Vision, Terrain, Tile, WalkGrid}

object ViewRender: // [FROZEN]
  val legend: Map[String, String] = Map(
    "@" -> "自己",
    "A" -> "Agent 托管的角色",
    "H" -> "人类操控的角色",
    "P" -> "待接受的圈心（虚线绿圈）",
    "G" -> "凝固中的圈心（绿圈）",
    "Y" -> "黄圈圈心",
    "~" -> "水面，不可走",
    "#" -> "障碍，不可走",
    "." -> "可走",
    "?" -> "视线外"
  )

  private val markerPriority = "AHPGY"

  def render(grid: WalkGrid, center: Tile, others: List[AvatarView], circles: List[Circle], rules: GameRules): ViewGrid =
    val seen = Vision.visible(grid, center, rules.visionRadius)
    val origin = Tile(center.x - rules.visionRadius, center.y - rules.visionRadius)
    val avatarMarkers = others.map { avatar =>
      val marker = avatar.controller match
        case Controller.Agent(_) => 'A'
        case Controller.Human    => 'H'
      avatar.tile -> marker
    }
    val circleMarkers = circles.flatMap { circle =>
      val marker = circle.phase match
        case CirclePhase.Proposed(_) => Some('P')
        case CirclePhase.Forming(_)  => Some('G')
        case CirclePhase.Settled(_)  => Some('Y')
        case CirclePhase.Dissolved   => None
      marker.map(circle.center -> _)
    }
    val markers = (avatarMarkers ++ circleMarkers).groupMapReduce(_._1)(_._2) { (left, right) =>
      if markerPriority.indexOf(left) <= markerPriority.indexOf(right) then left else right
    }

    val rows = List.tabulate(2 * rules.visionRadius + 1) { row =>
      (0 to 2 * rules.visionRadius).iterator.map { column =>
        val tile = Tile(origin.x + column, origin.y + row)
        if !seen(tile) then '?'
        else if tile == center then '@'
        else markers.getOrElse(tile, terrainMarker(grid, tile))
      }.mkString
    }
    ViewGrid(origin, rows, legend)

  private def terrainMarker(grid: WalkGrid, tile: Tile): Char =
    grid.terrainAt(tile) match
      case Some(Terrain.Water)                    => '~'
      case Some(Terrain.Building | Terrain.Trees) => '#'
      case Some(_)                                => '.'
      case None                                   => ' '
