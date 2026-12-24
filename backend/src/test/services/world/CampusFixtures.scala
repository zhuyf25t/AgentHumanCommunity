package services.world

import cats.effect.{IO, Resource}
import io.circe.Json
import io.circe.syntax.*
import java.awt.image.BufferedImage
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, LinkOption, Path, StandardCopyOption}
import java.security.MessageDigest
import java.util.HexFormat
import javax.imageio.ImageIO
import scala.jdk.CollectionConverters.*
import scala.util.Using
import services.system.objects.JsonConventions
import services.world.objects.{Terrain, Tile, WalkGrid}

/** Each package is a private copy. Only its staging tree is edited by tests. */
private[services] object CampusFixtures:
  private val noLinks = LinkOption.NOFOLLOW_LINKS

  private[world] def corridor(length: Int): WalkGrid =
    require(length > 0)
    WalkGrid(length, 1, Vector.fill(length)(Terrain.Walkable), Map.empty)

  private def tree(root: Path): List[Path] =
    Using.resource(Files.walk(root))(_.iterator.asScala.toList)

  private def independent: Resource[IO, Path] =
    Resource.make(IO.blocking(Files.createTempDirectory("ahc-campus-").toRealPath())) { root =>
      IO.blocking {
        tree(root).reverse.foreach(path => Files.deleteIfExists(path))
      }
    }

  private def json(path: Path): Json =
    JsonConventions.decodeStrict[Json](Files.readString(path, UTF_8)).fold(throw _, identity)

  private def write(path: Path, data: Json): Unit =
    Files.createDirectories(path.getParent)
    Files.writeString(path, data.noSpaces, UTF_8)
    ()

  private def copyBundled(root: Path, include: String => Boolean = _ => true): Unit =
    val staging = root.resolve("staging")
    def copy(name: String): Unit =
      val target = staging.resolve(name)
      require(target.startsWith(staging) && target.normalize() == target)
      Files.createDirectories(target.getParent)
      val source = Option(getClass.getResourceAsStream(s"/lan/assets/staging/$name"))
        .getOrElse(throw new IllegalStateException(s"Missing bundled asset $name"))
      Using.resource(source)(stream => Files.copy(stream, target))
      ()
    copy("manifest.json")
    val manifest = json(staging.resolve("manifest.json"))
    val files = manifest.hcursor.get[List[Json]]("files").fold(throw _, identity)
    files.foreach { file =>
      val path = file.hcursor.get[String]("path").fold(throw _, identity)
      if include(path) then copy(path)
    }

  private def copySlot(root: Path, slot: String, release: String): Unit =
    val staging = root.resolve("staging")
    val target = root.resolve(slot)
    require(Set("a", "b")(slot) && root.getFileName.toString.startsWith("ahc-campus-"))
    if Files.exists(target, noLinks) then
      require(Files.isDirectory(target, noLinks))
      tree(target).reverse.foreach(p => Files.deleteIfExists(p))
    tree(staging).foreach { source =>
      val out = target.resolve(staging.relativize(source))
      if Files.isDirectory(source, noLinks) then Files.createDirectories(out)
      else
        require(Files.isRegularFile(source, noLinks))
        Files.copy(source, out, StandardCopyOption.COPY_ATTRIBUTES)
    }
    write(root.resolve("candidate.json"), Json.obj("slot" -> slot.asJson, "release" -> release.asJson))

  /** Use the published manifest unchanged so digest verification also covers packaging. */
  private[services] def packaged: Resource[IO, Path] =
    independent.evalTap { root => IO.blocking {
      copyBundled(root)
      val manifest = json(root.resolve("staging/manifest.json"))
      copySlot(root, "a", manifest.hcursor.get[String]("release").fold(throw _, identity))
    }}

  private[services] def withDoors: Resource[IO, Path] =
    independent.evalTap { root =>
      IO.blocking {
        // The synthetic campus defines only two zones and three scenes. Use the real
        // atlas and outdoor layers without bringing unrelated scenes into its manifest.
        copyBundled(root, path =>
          !path.startsWith("scenes/") && (!path.startsWith("public/scenes/") ||
            path.startsWith("public/scenes/auditorium-outdoor/") && path.endsWith(".png")))
        val staging = root.resolve("staging")
        val atlas = staging.resolve("public/atlas/regions.json")
        val data = json(atlas)
        val regions = data.hcursor.get[List[Json]]("regions").fold(throw _, identity)
        val kept = regions.filter(_.hcursor.get[String]("zoneId").exists(Set("auditorium", "jinchunyuan")))
        write(atlas, data.mapObject(_.add("regions", kept.asJson)))
        addDoors(staging)
      }.flatMap(_ => seal(root))
    }

  /** A narrow hall provides exactly one possible landing. */
  private[world] def singleLanding(root: Path): IO[Unit] = IO.blocking {
    val stage = root.resolve("staging")
    val blocks = (for
      x <- 0 until 11
      y <- 0 until 11
      if x != 5 || y != 8
    yield Tile(x, y) -> 3).toMap
    write(stage.resolve("scenes/auditorium-hall/map.tmj"),
      mapData(11, 11, Some(Tile(5, 8)), blocks))
    write(stage.resolve("public/scenes/auditorium-hall/map.tmj"),
      mapData(11, 11, None, blocks))
  }.flatMap(_ => seal(root))

  /** Both entrances border the only legal outdoor tile. Their destinations
    * have disjoint arrival sets, so the requested door is observable.
    */
  private[world] def twoEntrances(root: Path): IO[Unit] = IO.blocking {
    addDoors(root.resolve("staging"), choice = true)
  }.flatMap(_ => seal(root))

  /** Recompute the complete digest before publishing an intentionally changed fixture.
    * This allows malformed maps to reach the semantic checks.
    */
  private[services] def seal(root: Path, slot: String = "a"): IO[Unit] = IO.blocking {
    val staging = root.resolve("staging")
    val manifest = staging.resolve("manifest.json")
    val files = tree(staging).filter(p => p != manifest && Files.isRegularFile(p, noLinks))
      .map(file => staging.relativize(file).iterator.asScala.mkString("/") -> file).sortBy(_._1)
    val hash = MessageDigest.getInstance("SHA-256")
    def field(raw: String): Unit =
      val bytes = raw.getBytes(UTF_8)
      hash.update(ByteBuffer.allocate(4).putInt(bytes.length).array())
      hash.update(bytes)
    field("thu")
    val entries = files.map { case (path, file) =>
      val bytes = Files.readAllBytes(file)
      val digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))
      field(path)
      field(bytes.length.toString)
      field(digest)
      Json.obj("path" -> path.asJson, "length" -> bytes.length.asJson, "sha256" -> digest.asJson)
    }
    val release = "rel-" + HexFormat.of().formatHex(hash.digest())
    write(manifest, Json.obj("campus" -> "thu".asJson, "release" -> release.asJson, "files" -> entries.asJson))
    copySlot(root, slot, release)
  }

  private def mapData(
    width: Int, height: Int, reference: Option[Tile], obstacles: Map[Tile, Int]
  ): Json =
    def property(name: String, kind: String, value: Json): Json =
      Json.obj("name" -> name.asJson, "type" -> kind.asJson, "value" -> value)
    val properties = property("attribution", "string", "AHC test map".asJson) ::
      reference.toList.flatMap(p => List(
        property("referenceX", "int", p.x.asJson), property("referenceY", "int", p.y.asJson)))
    val cells = Vector.tabulate(width * height)(i => obstacles.getOrElse(Tile(i % width, i / width), 1))
    val tiles = List("Walkable", "Barrier", "OpaqueBarrier").zipWithIndex.map { case (name, id) =>
      Json.obj("id" -> id.asJson, "properties" -> Json.arr(property("terrain", "string", name.asJson)))
    }
    val layer = Json.obj("type" -> "tilelayer".asJson, "name" -> "terrain".asJson,
      "width" -> width.asJson, "height" -> height.asJson, "data" -> cells.asJson)
    Json.obj("type" -> "map".asJson, "orientation" -> "orthogonal".asJson, "infinite" -> false.asJson,
      "width" -> width.asJson, "height" -> height.asJson, "tilewidth" -> 16.asJson,
      "tileheight" -> 16.asJson, "properties" -> properties.asJson, "layers" -> Json.arr(layer),
      "tilesets" -> Json.arr(Json.obj("firstgid" -> 1.asJson, "tiles" -> tiles.asJson)))

  private def addDoors(staging: Path, choice: Boolean = false): Unit =
    val outdoor = "auditorium-outdoor"
    val hall = "auditorium-hall"
    val garden = "jinchunyuan-garden"
    def zone(id: String, name: String, scene: String): Json =
      Json.obj("id" -> id.asJson, "name" -> name.asJson, "outdoor" -> scene.asJson,
        "capacity" -> 100.asJson, "initiallyOpen" -> true.asJson)
    def scene(
      id: String, zone: String, width: Int, height: Int, reference: Tile,
      obstacles: Map[Tile, Int], doors: List[(Tile, String, Tile)]
    ): Json =
      val grid = s"scenes/$id/map.tmj"
      val publicDir = staging.resolve(s"public/scenes/$id")
      write(staging.resolve(grid), mapData(width, height, Some(reference), obstacles))
      write(publicDir.resolve("map.tmj"), mapData(width, height, None, obstacles))
      write(publicDir.resolve("inspect.json"), Json.arr())
      write(publicDir.resolve("portals.json"), doors.map { case (p, next, _) =>
        Json.obj("entrance" -> p.asJson, "destination" -> next.asJson)
      }.asJson)
      if id != outdoor then
        val image = new BufferedImage(width * 16, height * 16, BufferedImage.TYPE_INT_ARGB)
        try
          require(ImageIO.write(image, "png", publicDir.resolve("foreground.png").toFile))
          val graphics = image.createGraphics()
          try
            graphics.setColor(new java.awt.Color(66, 114, 83))
            graphics.fillRect(0, 0, image.getWidth, image.getHeight)
          finally graphics.dispose()
          require(ImageIO.write(image, "png", publicDir.resolve("ground.png").toFile))
        finally image.flush()
      val portals = doors.map { case (p, next, anchor) =>
        Json.obj("entrance" -> p.asJson,
          "destination" -> Json.obj("scene" -> next.asJson, "tile" -> anchor.asJson))
      }
      Json.obj("id" -> id.asJson, "zoneId" -> zone.asJson, "grid" -> grid.asJson,
        "portals" -> portals.asJson)
    val zones = List(zone("auditorium", "大礼堂区", outdoor), zone("jinchunyuan", "近春园区", garden))
    val blocks = if choice then
      (for
        x <- 0 until 100
        y <- 0 until 75
        if x != 50 || y != 44
      yield Tile(x, y) -> 3).toMap
    else List(Tile(50, 43), Tile(49, 43), Tile(51, 43), Tile(50, 42)).map(_ -> 3).toMap
    val doors = (Tile(50, 43), hall, Tile(5, 8)) ::
      Option.when(choice)((Tile(51, 44), hall, Tile(9, 2))).toList
    val scenes = List(
      scene(hall, "auditorium", 11, 11, Tile(5, 8),
        Map(Tile(5, 9) -> 3, Tile(6, 8) -> 3, Tile(1, 1) -> 2),
        List((Tile(5, 9), outdoor, Tile(50, 44)))),
      scene(outdoor, "auditorium", 100, 75, if choice then Tile(50, 44) else Tile(61, 35),
        blocks, doors),
      scene(garden, "jinchunyuan", 11, 11, Tile(5, 5), Map.empty, Nil))
    write(staging.resolve("campus.json"), Json.obj("zones" -> zones.asJson, "scenes" -> scenes.asJson))
