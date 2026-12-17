package services.profile.api

import cats.effect.IO
import java.nio.file.Path
import services.profile.objects.SkinCatalog
import services.profile.utils.SkinCatalogLoader
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.CommandError

/** 从已核验的发布目录加载皮肤。 */
final case class LoadSkinCatalogMessage(root: Path)
    extends APIMessage[Either[CommandError, SkinCatalog]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, SkinCatalog]] =
    SkinCatalogLoader.load(root)
