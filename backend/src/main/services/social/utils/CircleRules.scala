package services.social.utils

import services.identity.objects.AccountId
import services.social.objects.{Circle, CirclePhase}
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

  private[social] def landmark(circle: Circle): Option[CircleLandmark] =
    circle.phase match
      case CirclePhase.Dissolved => None
      case CirclePhase.Settled => Some(CircleLandmark.Seekable(circle.center))
      case CirclePhase.Proposed(_) => Some(CircleLandmark.AnchorOnly(circle.center))

  private[social] def active(phase: CirclePhase, now: Timestamp): Boolean = phase match
    case CirclePhase.Proposed(expiresAt) => now.isBefore(expiresAt)
    case CirclePhase.Settled => true
    case CirclePhase.Dissolved => false

  /** 人数只决定何时固定。离场和退圈都不会把已固定的圈改回接纳。 */
  private[social] def afterJoin(phase: CirclePhase, size: Int, rules: GameRules): CirclePhase =
    phase match
      case CirclePhase.Proposed(_) if size >= rules.settleQuorum => CirclePhase.Settled
      case _ => phase

  private[social] enum EndReason:
    case Ordinary, Silent, ZoneClosed

  private[social] def silent(last: Timestamp, now: Timestamp, rules: GameRules): Boolean =
    !now.isBefore(last.plusSeconds(rules.settledIdleExpireHours * 3600L))
