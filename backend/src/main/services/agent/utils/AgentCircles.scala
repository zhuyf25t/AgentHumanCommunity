package services.agent.utils

import cats.data.EitherT
import cats.effect.IO
import services.social.objects.{Circle, CircleId, CirclePhase, Openness}
import services.social.tables.CircleTable
import services.system.api.Connection
import services.system.objects.{ArtSnapshot, CommandError}
import services.world.api.{UpdateBodyCircleMessage, WorldRuntime}
import services.world.objects.CircleLandmark

private[agent] object AgentCircles:
  private[agent] def valid(c: Circle, snapshot: ArtSnapshot): Boolean =
    c.phase != CirclePhase.Dissolved && snapshot.campus.scenes.get(c.center.scene).exists { scene =>
      snapshot.status.get(scene.zoneId).exists(_.isOpen) && scene.reachable.contains(c.center.tile)
    }

  private[agent] def refresh(
    connection: Connection, id: CircleId, snapshot: ArtSnapshot
  )(using WorldRuntime): EitherT[IO, CommandError, Option[Circle]] =
    for
      current <- EitherT.liftF(CircleTable.lock(connection, id))
      active = current.filter(valid(_, snapshot))
      landmark = active.map { c =>
        c.phase match
          case CirclePhase.Settled(Openness.Open) => CircleLandmark.Seekable(c.center)
          case _ => CircleLandmark.AnchorOnly(c.center)
      }
      _ <- EitherT(UpdateBodyCircleMessage(id, landmark).plan(connection))
    yield active
