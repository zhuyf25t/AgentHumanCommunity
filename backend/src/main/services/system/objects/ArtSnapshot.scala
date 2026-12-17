package services.system.objects

import java.nio.file.Path
import services.profile.objects.{SkinCatalog, SkinId}
import services.world.objects.{Campus, SceneId, ZoneId, ZoneStatus}

final case class ArtSnapshot private[system] (
  publicIndex: ArtIndex,
  campus: Campus,
  status: Map[ZoneId, ZoneStatus],
  skins: SkinCatalog,
  private[system] val directory: Path,
  private[system] val pendingSkins: Set[SkinId] = Set.empty,
  private[services] val pendingCampus: Option[Map[SceneId, ZoneId]] = None,
  private[services] val reopening: Map[ZoneId, Timestamp] = Map.empty,
  private[system] val school: Option[String] = None
):
  def release: ReleaseId = publicIndex.release
  private[system] def pending: Boolean = pendingSkins.nonEmpty || pendingCampus.nonEmpty
