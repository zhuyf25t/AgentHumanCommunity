package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.social.objects.{CircleId, CirclePhase, Openness}
import services.social.tables.CircleTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{TerrainGrid, WorldClock, WorldEdit}

/** 同步可驻留和可公开加入的圈地标。 */
final case class UpdateBodyCircleMessage(
  circle: CircleId, landmark: Option[CircleLandmark],
  leaving: Option[AccountId] = None
)(using world: WorldRuntime) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      held <- lift(edit.locked)
      // If world locks have already been taken, the caller verified the circle
      // under its row lock. Re-acquiring an earlier lock would invert the order.
      current <- if held.nonEmpty then lift(IO.pure(landmark))
        else lift(CircleTable.lock(connection, circle).map(_.flatMap { row =>
          row.phase match
            case CirclePhase.Dissolved => None
            case CirclePhase.Settled(Openness.Open) => Some(CircleLandmark.Seekable(row.center))
            case _ => Some(CircleLandmark.AnchorOnly(row.center))
        }))
      valid = current.filter { mark =>
        val center = mark match
          case CircleLandmark.Seekable(loc) => loc
          case CircleLandmark.AnchorOnly(loc) => loc
        WorldClock.open(edit.snapshot, center.scene) && edit.snapshot.campus.scenes.get(center.scene).exists { scene =>
          scene.reachable.contains(center.tile) && TerrainGrid.walkable(scene.grid, center.tile)
        }
      }
      _ <- lift(edit.landmark(circle, valid))
      _ <- leaving match
        case None => lift(IO.unit)
        case Some(id) =>
          for
            _ <- prepare(connection, edit, Set(id), lockRows = false)
            state <- lift(edit.view)
            _ <- state.online.get(id).flatMap(_.agent).filter(_.body == BodyState.Stay(circle)) match
              case None => lift(IO.unit)
              case Some(agent) =>
                for
                  _ <- stopped(edit, id, Some(agent.copy(body = BodyState.Idle)))
                  _ <- lift(edit.rotate(id))
                yield ()
          yield ()
    yield ()).value
