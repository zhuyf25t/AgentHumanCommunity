package services.profile.api

import cats.effect.IO
import services.profile.objects.Skin
import services.system.api.{ArtRuntime, Connection, NoRequestMessage}
import services.system.objects.CommandError

/** 查询可选皮肤和系列。 */
final case class ListSkinsMessage()
    (using art: ArtRuntime)
    extends NoRequestMessage[Either[CommandError, List[Skin]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Skin]]] =
    art.pin(connection).map(release => Right(release.skins.entries))
