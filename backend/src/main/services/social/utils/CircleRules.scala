package services.social.utils

import services.identity.objects.AccountId
import services.social.objects.{Circle, CirclePhase, Openness}
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason, Timestamp}
import services.world.objects.{CircleLandmark, GameRules, Location, Terrain, Tile, ZoneId, ZoneStatus}

private[social] object CircleRules:
  private[social] def canManage(circle: Circle, me: AccountId): Boolean =
    circle.creator == me && circle.members.contains(me)

  private[social] def distance(a: Tile, b: Tile): Double =
    math.hypot(a.x.toDouble - b.x, a.y.toDouble - b.y)

  private[social] def inside(center: Location, here: Option[Location], rules: GameRules): Boolean =
    here.exists(p => p.scene == center.scene && distance(center.tile, p.tile) <= rules.circleRadius)

  private[social] def inRange(center: Location, here: Option[Location],
      rules: GameRules): Either[CommandError, Unit] =
    if here.isEmpty then Left(CommandError.Conflict(ConflictReason.NotInWorld))
    else Either.cond(inside(center, here, rules), (), CommandError.OutOfRange(rules.circleRadius))

  private[social] def validCenter(snapshot: ArtSnapshot, center: Location, zone: ZoneId): Boolean =
    snapshot.campus.scenes.get(center.scene).exists { scene =>
      val grid = scene.grid
      val tile = center.tile
      scene.zoneId == zone && snapshot.status.contains(zone) &&
        tile.x >= 0 && tile.x < grid.width && tile.y >= 0 && tile.y < grid.height &&
        scene.reachable.contains(tile) && !grid.portals.contains(tile) &&
        grid.cells.lift(tile.y * grid.width + tile.x).contains(Terrain.Walkable)
    }

  private[social] def open(snapshot: ArtSnapshot, center: Location): Boolean =
    snapshot.campus.scenes.get(center.scene).exists { scene =>
      snapshot.status.get(scene.zoneId).contains(ZoneStatus.Open) &&
        !snapshot.reopening.contains(scene.zoneId) &&
        !snapshot.pendingCampus.exists(_.contains(center.scene)) &&
        validCenter(snapshot, center, scene.zoneId)
    }

  private[social] def reopening(snapshot: ArtSnapshot, center: Location): Boolean =
    snapshot.campus.scenes.get(center.scene).exists(scene => snapshot.reopening.contains(scene.zoneId))

  private[social] def landmark(circle: Circle): Option[CircleLandmark] =
    circle.phase match
      case CirclePhase.Dissolved => None
      case CirclePhase.Settled(Openness.Open) => Some(CircleLandmark.Seekable(circle.center))
      case CirclePhase.Settled(Openness.Closed) | CirclePhase.Proposed(_) | CirclePhase.Forming(_) =>
        Some(CircleLandmark.AnchorOnly(circle.center))

  private[social] def advance(
    phase: CirclePhase, present: Int, now: Timestamp,
    scatteredSince: Option[Timestamp], vacantSince: Option[Timestamp],
    lastMessageAt: Timestamp, rules: GameRules
  ): CirclePhase =
    def elapsed(since: Timestamp, seconds: Long): Boolean = !now.isBefore(since.plusSeconds(seconds))
    phase match
      case CirclePhase.Proposed(expiresAt) =>
        if now.isBefore(expiresAt) then phase else CirclePhase.Dissolved
      case CirclePhase.Forming(deadline) =>
        if !now.isBefore(deadline) then
          if present >= rules.settleQuorum then CirclePhase.Settled(Openness.Closed)
          else CirclePhase.Dissolved
        else if present < 2 && scatteredSince.exists(elapsed(_, rules.scatterGraceSec)) then
          CirclePhase.Dissolved
        else phase
      case CirclePhase.Settled(_) =>
        val quiet = elapsed(lastMessageAt, rules.settledIdleExpireHours * 3600L)
        val vacant = present == 0 && vacantSince.exists(elapsed(_, GameRules.scatteredExpireSec)) &&
          elapsed(lastMessageAt, GameRules.scatteredExpireSec)
        if quiet || vacant then CirclePhase.Dissolved else phase
      case CirclePhase.Dissolved => CirclePhase.Dissolved
