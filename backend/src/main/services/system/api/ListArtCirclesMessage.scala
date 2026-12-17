package services.system.api

import cats.effect.IO
import services.social.objects.CircleId
import services.social.tables.CircleTable
import services.system.objects.CommandError
import services.world.objects.SceneId

/** Read IDs in one short transaction. The mutating operation locks and rechecks each circle. */
private[system] final case class ListArtCirclesMessage(scene: SceneId)(using art: ArtRuntime)
    extends APIMessage[Either[CommandError, List[CircleId]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[CircleId]]] =
    art.pin(connection).flatMap { _ =>
      CircleTable.inScene(connection, scene).map(rows => Right(rows.map(_.id)))
    }
