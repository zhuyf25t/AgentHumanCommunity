package services.world.utils

import cats.syntax.all.*
import io.circe.{Decoder, Json, JsonObject}
import scala.collection.mutable
import services.system.objects.JsonConventions
import services.world.objects.*

private[world] object TerrainGrid:
  private given Decoder[Int] = JsonConventions.strictInt
  private val gids = Vector(Terrain.Walkable, Terrain.Barrier, Terrain.OpaqueBarrier)

  private[world] def parse(
    text: String, scene: SceneId, zoneId: ZoneId, portals: List[Portal]
  ): Either[String, LoadedMap] =
    for
      root <- JsonConventions.decodeStrict[JsonObject](text).left.map(_.getMessage)
      parsed <- readMap(root, published = false)
      (base, size, attribution) = parsed
      x <- property[Int](root, "referenceX", "int")
      y <- property[Int](root, "referenceY", "int")
      reference = Tile(x, y)
      _ <- ensure(portals.distinctBy(_.entrance).size == portals.size, "Duplicate entrance")
      _ <- ensure(portals.forall(p => cell(base, p.entrance).contains(Terrain.OpaqueBarrier)),
        "Entrance must be on an opaque barrier")
      grid = base.copy(portals = portals.map(p => p.entrance -> p).toMap)
      _ <- ensure(walkable(grid, reference), "Blocked or invalid reference tile")
    yield LoadedMap(scene, zoneId, grid, size, attribution, reference, flood(grid, reference, None))

  /** Published TMJs contain no private reference, destination anchor, image
    * path or editor layer. Door summaries are checked by LoadCampusMessage.
    */
  private[world] def parsePublic(text: String): Either[String, (WalkGrid, Int, String)] =
    JsonConventions.decodeStrict[JsonObject](text).left.map(_.getMessage)
      .flatMap(root => readMap(root, published = true))

  private def ensure(ok: Boolean, error: String): Either[String, Unit] =
    Either.cond(ok, (), error)

  private def field[A: Decoder](obj: JsonObject, key: String): Either[String, A] =
    obj(key).toRight(s"Missing $key")
      .flatMap(_.as[A].left.map(_ => s"Invalid $key"))

  private def property[A: Decoder](
    obj: JsonObject, key: String, kind: String
  ): Either[String, A] =
    for
      properties <- field[Vector[JsonObject]](obj, "properties")
      names <- properties.traverse(p => field[String](p, "name"))
      _ <- ensure(names.distinct.size == names.size, "Duplicate property name")
      prop <- properties.find(p => p("name").flatMap(_.asString).contains(key))
        .toRight(s"Missing property $key")
      _ <- ensure(prop("type").flatMap(_.asString).contains(kind), s"Invalid property $key")
      value <- field[A](prop, "value")
    yield value

  private val mapKeys = Set("type", "version", "tiledversion", "orientation", "renderorder",
    "width", "height", "tilewidth", "tileheight", "infinite", "nextlayerid", "nextobjectid",
    "properties", "layers", "tilesets")
  private val layerKeys = Set("id", "type", "name", "width", "height", "x", "y", "offsetx",
    "offsety", "visible", "opacity", "data")
  private val tilesetKeys = Set("firstgid", "name", "tilewidth", "tileheight", "tilecount",
    "columns", "imagewidth", "imageheight", "spacing", "margin", "tiles")

  private def publicFields(obj: JsonObject, allowed: Set[String]): Boolean =
    obj.keys.forall(allowed.contains) && obj.toIterable.forall {
      case ("layers" | "tilesets" | "tiles" | "data", _) => true
      case ("properties", props) =>
        props.asArray.exists(xs => xs.size == 1 &&
          xs.forall(_.asObject.exists(_.keys.toSet == Set("name", "type", "value"))))
      case (_, value) => value.isString || value.isNumber || value.isBoolean
    }

  private def readMap(
    root: JsonObject, published: Boolean
  ): Either[String, (WalkGrid, Int, String)] =
    for
      _ <- ensure(!published || publicFields(root, mapKeys), "Unknown public map data")
      _ <- ensure(root("type").forall(_.asString.contains("map")), "Invalid map type")
      layout <- field[String](root, "orientation")
      infinite <- field[Boolean](root, "infinite")
      _ <- ensure(layout == "orthogonal" && !infinite, "Expected a finite orthogonal map")
      width <- field[Int](root, "width")
      height <- field[Int](root, "height")
      size <- field[Int](root, "tilewidth")
      vertical <- field[Int](root, "tileheight")
      _ <- ensure(width > 0 && height > 0 && size > 0 && size == vertical, "Invalid map dimensions")
      attribution <- property[String](root, "attribution", "string")
      _ <- ensure(attribution.trim.nonEmpty && JsonConventions.validText(attribution), "Invalid attribution")
      sets <- field[Vector[JsonObject]](root, "tilesets")
      _ <- ensure(sets.size == 1, "Expected one embedded terrain tileset")
      _ <- validateTileset(sets.head, published)
      layers <- field[Vector[JsonObject]](root, "layers")
      terrain = layers.filter(o => o("name").flatMap(_.asString).contains("terrain"))
      _ <- ensure(terrain.size == 1 && (!published || layers.size == 1), "Expected one terrain layer")
      cells <- readLayer(terrain.head, width, height, published)
    yield (WalkGrid(width, height, cells, Map.empty), size, attribution)

  private def validateTileset(set: JsonObject, published: Boolean): Either[String, Unit] =
    for
      _ <- ensure(!set.contains("source") && (!published || publicFields(set, tilesetKeys)),
        "External or private tileset data")
      first <- field[Int](set, "firstgid")
      _ <- ensure(first == 1, "Expected firstgid 1")
      tiles <- field[Vector[JsonObject]](set, "tiles")
      _ <- ensure(tiles.size == gids.size, "Expected three logical tiles")
      ids <- tiles.traverse { tile =>
        for
          _ <- ensure(!published || publicFields(tile, Set("id", "properties")), "Unknown tile fields")
          id <- field[Int](tile, "id")
          name <- property[String](tile, "terrain", "string")
          semantic <- Terrain.fromString(name)
          _ <- ensure(gids.lift(id).contains(semantic), "Incorrect terrain mapping")
        yield id
      }
      _ <- ensure(ids.distinct.size == ids.size, "Duplicate local tile id")
    yield ()

  private def readLayer(
    layer: JsonObject, width: Int, height: Int, published: Boolean
  ): Either[String, Vector[Terrain]] =
    for
      _ <- ensure(!published || publicFields(layer, layerKeys), "Unknown public terrain layer data")
      kind <- field[String](layer, "type")
      w <- field[Int](layer, "width")
      h <- field[Int](layer, "height")
      _ <- ensure(kind == "tilelayer" && w == width && h == height, "Invalid terrain layer")
      _ <- ensure(!layer.contains("chunks") &&
        List("x", "y", "offsetx", "offsety", "startx", "starty").forall { key =>
          layer(key).forall(_.asNumber.flatMap(_.toLong).contains(0L))
        }, "Terrain layer must start at the origin")
      data <- field[Vector[Int]](layer, "data")
      _ <- ensure(data.size.toLong == width.toLong * height, "Invalid terrain layer length")
      _ <- ensure(data.forall(gid => gid >= 1 && gid <= gids.size), "Unknown or transformed terrain GID")
    yield data.map(gid => gids(gid - 1))

  private[world] def cell(grid: WalkGrid, tile: Tile): Option[Terrain] =
    if tile.x < 0 || tile.x >= grid.width || tile.y < 0 || tile.y >= grid.height then None
    else
      val index = tile.y.toLong * grid.width + tile.x
      if index < grid.cells.size then Some(grid.cells(index.toInt)) else None

  private[world] def walkable(grid: WalkGrid, tile: Tile): Boolean =
    cell(grid, tile).contains(Terrain.Walkable) && !grid.portals.contains(tile)

  private[world] def next(tile: Tile, facing: Facing): Tile = facing match
    case Facing.N => tile.copy(y = tile.y - 1)
    case Facing.E => tile.copy(x = tile.x + 1)
    case Facing.S => tile.copy(y = tile.y + 1)
    case Facing.W => tile.copy(x = tile.x - 1)

  private[world] def distance(a: Tile, b: Tile): Double =
    math.hypot(a.x.toDouble - b.x, a.y.toDouble - b.y)

  private[world] def adjacent(a: Tile, b: Tile): Boolean =
    (a.x.toLong - b.x).abs + (a.y.toLong - b.y).abs == 1L

  private[world] def flood(grid: WalkGrid, start: Tile, maxSteps: Option[Int]): Set[Tile] =
    if !walkable(grid, start) || maxSteps.exists(_ < 0) then Set.empty
    else
      val seen = mutable.HashSet(start)
      val queue = mutable.Queue(start -> 0)
      while queue.nonEmpty do
        val (tile, steps) = queue.dequeue()
        if maxSteps.forall(steps < _) then
          Facing.values.foreach { d =>
            val neighbor = next(tile, d)
            if walkable(grid, neighbor) && seen.add(neighbor) then queue.enqueue((neighbor, steps + 1))
          }
      seen.toSet

  private[world] def arrivals(target: LoadedMap, anchor: Tile): Vector[Location] =
    flood(target.grid, anchor, Some(2)).intersect(target.reachable).toVector
      .sortBy(t => (t.y, t.x)).map(t => Location(target.scene, t))
