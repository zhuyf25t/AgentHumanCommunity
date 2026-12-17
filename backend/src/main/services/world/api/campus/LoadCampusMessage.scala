package services.world.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import io.circe.Decoder
import io.circe.derivation.ConfiguredDecoder
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, LinkOption, Path}
import scala.jdk.CollectionConverters.*
import scala.util.Using
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.{CommandError, JsonConventions}
import services.world.objects.*
import services.world.utils.{CampusChecks, TerrainGrid}

/** Load the immutable slot already authenticated by ArtRuntime, or the bundled campus.
  * No files from the candidate can change world state until both projections agree.
  */
final case class LoadCampusMessage(root: Option[Path])
    extends APIMessage[Either[CommandError, Campus]] with LiveCapable:

  private final case class SceneFile(
    id: SceneId, zoneId: ZoneId, grid: String, portals: List[Portal]
  )
  private final case class Manifest(zones: List[Zone], scenes: List[SceneFile])
  private final case class Detail(tile: Tile, text: String)

  private given Decoder[Location] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Location])
  private given Decoder[Portal] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Portal])
  private given Decoder[SceneFile] = JsonConventions.closedRecord(ConfiguredDecoder.derived[SceneFile])
  private given Decoder[Manifest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Manifest])
  private given Decoder[Detail] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Detail])

  override def plan(connection: Connection): IO[Either[CommandError, Campus]] =
    val directory = root.getOrElse(Path.of("lan", "assets", "staging"))
    (for
      campus <- EitherT(IO.blocking(load(directory)))
      _ <- EitherT(verifyPublicMaps(directory, campus.scenes))
    yield campus).value

  /** Relative names are fixed literals or assembled from strictly decoded SceneIds.
    * Never follow the path supplied by a manifest, even before checking its spelling.
    */
  private def read(directory: Path, name: String): Either[String, String] =
    try
      root match
        case None =>
          Option(getClass.getResourceAsStream(s"/lan/assets/staging/$name"))
            .toRight(s"Missing bundled file $name")
            .map(stream => Using.resource(stream) { in =>
              StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(in.readAllBytes())).toString
            })
        case Some(_) =>
          val base = directory.toAbsolutePath
          val file = base.resolve(name)
          val links = file.iterator().asScala.scanLeft(file.getRoot)((p, part) => p.resolve(part))
            .exists(p => Files.isSymbolicLink(p))
          if base != base.normalize() || !file.normalize().startsWith(base) ||
              links || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) then
            Left(s"Unsafe or missing file $name")
          else Right(Files.readString(file, StandardCharsets.UTF_8))
    catch
      case _: IOException | _: SecurityException => Left(s"Cannot read $name")

  private def decode[A: Decoder](directory: Path, name: String): Either[String, A] =
    read(directory, name).flatMap(raw =>
      JsonConventions.decodeStrict[A](raw).leftMap(_ => s"Invalid JSON in $name"))

  private def load(directory: Path): Either[CommandError, Campus] =
    (for
      spec <- decode[Manifest](directory, "campus.json")
      zones = spec.zones.map(z => z.copy(name = z.name.strip()))
      ids = zones.map(_.id).toSet
      _ <- Either.cond(zones.nonEmpty && ids.size == zones.size &&
        zones.forall(_.name.nonEmpty) && zones.distinctBy(_.outdoor).size == zones.size,
        (), "Invalid or duplicate zone or outdoor scene")
      _ <- Either.cond(spec.scenes.distinctBy(_.id).size == spec.scenes.size &&
        spec.scenes.forall(s => ids(s.zoneId) && s.grid == s"scenes/${s.id}/map.tmj"),
        (), "Invalid scene, owner or grid path")
      maps <- spec.scenes.traverse { scene =>
        for
          text <- read(directory, s"scenes/${scene.id}/map.tmj")
          parsed <- TerrainGrid.parse(text, scene.id, scene.zoneId, scene.portals)
          _ <- MapMeta.checked(parsed.meta)
        yield scene.id -> parsed
      }
      campus = Campus(zones, maps.toMap)
      _ <- Either.cond(CampusChecks.validPortals(campus), (), "Invalid portal or landing")
      _ <- Either.cond(zones.forall { zone =>
        campus.scenes.get(zone.outdoor).forall(_.zoneId == zone.id) &&
          (!zone.initiallyOpen || CampusChecks.canOpen(campus, zone))
      }, (), "Missing outdoor map or disconnected scene")
    yield campus).leftMap(CommandError.Invalid("campus", _))

  private def verifyPublicMaps(
    directory: Path, scenes: Map[SceneId, LoadedMap]
  ): IO[Either[CommandError, Unit]] = IO.blocking {
    scenes.values.toList.traverse_ { scene =>
      val base = s"public/scenes/${scene.scene}"
      for
        text <- read(directory, s"$base/map.tmj")
        projection <- TerrainGrid.parsePublic(text)
        (grid, size, attribution) = projection
        _ <- Either.cond(grid == scene.grid.copy(portals = Map.empty) &&
          size == scene.tileSizePx && attribution == scene.attribution,
          (), s"Mismatched terrain in $base")
        portals <- decode[List[PortalBrief]](directory, s"$base/portals.json")
        _ <- Either.cond(portals.size == scene.grid.portals.size &&
          portals.distinctBy(_.entrance).size == portals.size &&
          portals.forall(p => scene.grid.portals.get(p.entrance)
            .exists(_.destination.scene == p.destination)),
          (), s"Mismatched portals in $base")
        details <- decode[List[Detail]](directory, s"$base/inspect.json")
        _ <- Either.cond(details.distinctBy(_.tile).size == details.size &&
          details.forall { d =>
            TerrainGrid.cell(scene.grid, d.tile).isDefined &&
              !scene.grid.portals.contains(d.tile) && d.text.strip().nonEmpty &&
              JsonConventions.validText(d.text) && d.text.codePointCount(0, d.text.length) <= 80
          }, (), s"Invalid inspection point in $base")
      yield ()
    }.leftMap(CommandError.Invalid("campus", _))
  }
