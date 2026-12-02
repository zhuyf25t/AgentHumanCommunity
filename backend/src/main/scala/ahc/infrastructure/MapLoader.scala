package ahc.infrastructure

import ahc.services.world.objects.{LoadedMap, MapMeta, Terrain, Tile, WalkGrid}
import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}

object MapLoader: // [FROZEN]
  private val formatError = "地图格式：需要合法的 JSON、orthogonal 朝向与 infinite=false"
  private val sizeError = "瓦片尺寸：tilewidth 与 tileheight 必须为相等的正整数"
  private val layerError = "地形图层：需要唯一的 terrain 瓦片图层，正宽高与地图一致，data 长度等于宽乘高"
  private val tilesetError = "内嵌图块集：需要一个内嵌 tileset、有效的 firstgid、唯一 tile id 及一致的 terrain 与 walkable 属性"
  private val gidError = "地形 gid：必须为未翻转的正整数，且能在图块集中找到对应的 tile id"
  private val propertiesError = "地图属性：需要非空 version、attribution 字符串及整数 spawnX、spawnY"
  private val spawnError = "出生点必须在地图内并可行走"

  private def field(obj: Json, name: String): Option[Json] =
    obj.asObject.flatMap(_(name))

  private def integer(value: Json): Option[Int] =
    value.asNumber.flatMap(_.toInt)

  private def intField(obj: Json, name: String): Option[Int] =
    field(obj, name).flatMap(integer)

  private def property(obj: Json, name: String, kind: String): Option[Json] =
    field(obj, "properties").flatMap(_.asArray).flatMap { entries =>
      entries.filter(p => field(p, "name").flatMap(_.asString).contains(name)) match
        case Vector(entry) if field(entry, "type").forall(_.asString.contains(kind)) => field(entry, "value")
        case _ => None
    }

  private def terrainLayer(root: Json): Option[(Int, Int, Vector[Json])] =
    for
      width <- intField(root, "width").filter(_ > 0)
      height <- intField(root, "height").filter(_ > 0)
      layers <- field(root, "layers").flatMap(_.asArray)
      layer <- layers.filter { l =>
        field(l, "type").flatMap(_.asString).contains("tilelayer") &&
          field(l, "name").flatMap(_.asString).contains("terrain")
      } match
        case Vector(single) => Some(single)
        case _ => None
      if intField(layer, "width").contains(width) && intField(layer, "height").contains(height)
      data <- field(layer, "data").flatMap(_.asArray)
      if data.length.toLong == width.toLong * height
    yield (width, height, data)

  private def tileDefinition(tile: Json): Option[(Int, Terrain)] =
    for
      id <- intField(tile, "id").filter(_ >= 0)
      name <- property(tile, "terrain", "string").flatMap(_.asString)
      terrain <- Terrain.values.find(_.toString == name)
      walkable <- property(tile, "walkable", "bool").flatMap(_.asBoolean)
      if walkable == terrain.walkable
    yield id -> terrain

  private def tileset(root: Json): Option[(Int, Map[Int, Terrain])] =
    for
      sets <- field(root, "tilesets").flatMap(_.asArray)
      set <- sets match
        case Vector(single) if field(single, "source").isEmpty => Some(single)
        case _ => None
      firstGid <- intField(set, "firstgid").filter(_ > 0)
      tiles <- field(set, "tiles").flatMap(_.asArray)
      entries <- tiles.traverse(tileDefinition)
      byId = entries.toMap
      if byId.size == entries.size
    yield (firstGid, byId)

  private def metadata(root: Json, width: Int, height: Int, size: Int): Option[MapMeta] =
    for
      version <- property(root, "version", "string").flatMap(_.asString).filter(_.trim.nonEmpty)
      x <- property(root, "spawnX", "int").flatMap(integer)
      y <- property(root, "spawnY", "int").flatMap(integer)
      attribution <- property(root, "attribution", "string").flatMap(_.asString).filter(_.trim.nonEmpty)
    yield MapMeta(version, width, height, size, Tile(x, y), attribution)

  def parse(json: String): Either[String, LoadedMap] =
    for
      root <- io.circe.parser.parse(json).leftMap(_ => formatError)
      _ <- Either.cond(field(root, "orientation").flatMap(_.asString).contains("orthogonal") &&
        field(root, "infinite").flatMap(_.asBoolean).contains(false), (), formatError)
      size <- intField(root, "tilewidth").filter(n => n > 0 && intField(root, "tileheight").contains(n)).toRight(sizeError)
      layer <- terrainLayer(root).toRight(layerError)
      (width, height, data) = layer
      definitions <- tileset(root).toRight(tilesetError)
      (firstGid, byId) = definitions
      cells <- data.traverse { value =>
        integer(value).filter(gid => gid > 0 && gid < 0x20000000).flatMap(gid => byId.get(gid - firstGid))
      }.toRight(gidError)
      grid <- WalkGrid.from(width, height, cells).leftMap(_ => layerError)
      meta <- metadata(root, width, height, size).toRight(propertiesError)
      _ <- Either.cond(grid.isWalkable(meta.spawn), (), spawnError)
    yield LoadedMap(meta, grid)

  def load(path: Path): IO[LoadedMap] =
    IO.blocking(Files.readString(path, StandardCharsets.UTF_8)).flatMap { text =>
      IO.fromEither(parse(text).leftMap(reason => new IllegalArgumentException(reason)))
    }

  def bundled: IO[LoadedMap] =
    IO.blocking {
      val stream = Option(getClass.getResourceAsStream("/lan/map.tmj")).getOrElse(
        throw IllegalStateException("试玩包缺少地图，请重新构建 ahc-lan.jar"))
      scala.util.Using.resource(stream)(in => new String(in.readAllBytes(), StandardCharsets.UTF_8))
    }.flatMap(text => IO.fromEither(parse(text).leftMap(reason => new IllegalArgumentException(reason))))
