package services.world

import io.circe.Decoder
import io.circe.generic.semiauto.deriveDecoder
import java.nio.file.{Files, Path}
import services.system.objects.JsonConventions
import services.world.objects.*
import services.world.utils.*

final class TerrainSpec extends munit.FunSuite:
  private val scene = SceneId.parse("auditorium-outdoor").fold(s => fail(s), identity)
  private val zone = ZoneId.parse("auditorium").fold(s => fail(s), identity)
  private val assets = Path.of("..", "assets", "campuses", "thu")
  private val vectors = Path.of("..", "contract", "test-vectors", "vision.json")
  private val source =
    """{"orientation":"orthogonal","infinite":false,"width":3,"height":1,
      |"tilewidth":16,"tileheight":16,
      |"properties":[{"name":"attribution","type":"string","value":"map"},
      |{"name":"referenceX","type":"int","value":0},{"name":"referenceY","type":"int","value":0}],
      |"layers":[{"name":"terrain","type":"tilelayer","width":3,"height":1,"x":0,"y":0,"data":[1,2,3]}],
      |"tilesets":[{"firstgid":1,"tiles":[
      |{"id":0,"properties":[{"name":"terrain","type":"string","value":"Walkable"}]},
      |{"id":1,"properties":[{"name":"terrain","type":"string","value":"Barrier"}]},
      |{"id":2,"properties":[{"name":"terrain","type":"string","value":"OpaqueBarrier"}]}]}]}""".stripMargin
  private val door = Portal(Tile(2, 0), Location(scene, Tile(0, 0)))

  private def parse(text: String, portals: List[Portal] = Nil): Either[String, LoadedMap] =
    TerrainGrid.parse(text, scene, zone, portals)

  private def open(w: Int, h: Int): WalkGrid =
    WalkGrid(w, h, Vector.fill(w * h)(Terrain.Walkable), Map.empty)

  test("真实校区参考格、尺寸及按行存储的地形一致") {
    val text = Files.readString(assets.resolve("scenes/auditorium-outdoor/map.tmj"))
    val map = parse(text).fold(s => fail(s), identity)
    assertEquals((map.grid.width, map.grid.height, map.tileSizePx), (100, 75, 16))
    assertEquals(map.referenceTile, Tile(61, 35))
    assert(map.reachable.contains(map.referenceTile))
    assertEquals(TerrainGrid.cell(map.grid, Tile(50, 37)), Some(Terrain.OpaqueBarrier))
    assertEquals(TerrainGrid.cell(map.grid, Tile(-1, 1)), None)
    assertEquals(TerrainGrid.cell(map.grid, Tile(100, 0)), None)
    assertEquals(TerrainGrid.cell(map.grid, Tile(0, 75)), None)
  }

  test("发布目录内外两份地图使用同一逻辑网格，内图不能替代公开图") {
    val staging = Path.of("..", "assets", "staging")
    val path = Path.of("scenes", "auditorium-outdoor", "map.tmj")
    val internal = Files.readString(staging.resolve(path))
    val published = Files.readString(staging.resolve("public").resolve(path))
    val map = parse(internal).fold(s => fail(s), identity)
    assertEquals(TerrainGrid.parsePublic(published), Right((map.grid, map.tileSizePx, map.attribution)))
    assert(TerrainGrid.parsePublic(internal).isLeft)
    assert(parse(published).isLeft)
  }

  test("解析 GID，入口只能在不透明障碍上，公开图不得泄露内部属性") {
    val map = parse(source, List(door)).fold(s => fail(s), identity)
    assertEquals(map.grid.cells, Vector(Terrain.Walkable, Terrain.Barrier, Terrain.OpaqueBarrier))
    assertEquals(map.grid.portals, Map(door.entrance -> door))
    assertEquals(map.reachable, Set(Tile(0, 0)))
    assert(parse(source, List(door, door)).isLeft)
    List(Tile(-1, 0), Tile(0, 0), Tile(1, 0)).foreach { tile =>
      assert(parse(source, List(door.copy(entrance = tile))).isLeft)
    }
    val published = source.linesIterator.filterNot(_.contains("referenceX")).mkString
      .replace("\"map\"},\"layers\"", "\"map\"}],\"layers\"")
    assertEquals(TerrainGrid.parsePublic(published),
      Right((map.grid.copy(portals = Map.empty), 16, "map")))
    assert(TerrainGrid.parsePublic(source).isLeft)
    assert(TerrainGrid.parsePublic(published.replace("\"firstgid\"", "\"image\":\"foo\",\"firstgid\"")).isLeft)
  }

  test("拒绝歪斜、错误尺寸、非法地形映射、变换标志、重复字段和无效参考格") {
    val cases = List(
      "orthogonal" -> "isometric",
      "false" -> "true",
      "\"tileheight\":16" -> "\"tileheight\":32",
      "\"tilewidth\":16" -> "\"tilewidth\":\"16\"",
      "\"x\":0" -> "\"x\":1",
      "\"width\":3" -> "\"width\":0",
      "\"height\":1" -> "\"height\":2147483647",
      "[1,2,3]" -> "[1,2]",
      "[1,2,3]" -> "[1,0,3]",
      "[1,2,3]" -> "[1,2147483650,3]",
      "[1,2,3]" -> "[1,2.00000000000000000001,3]",
      "[1,2,3]" -> "[1,4,3]",
      "[1,2,3]" -> "[2,1,3]",
      "\"firstgid\":1" -> "\"firstgid\":2",
      "\"firstgid\":1" -> "\"firstgid\":1,\"source\":\"tiles.tsx\"",
      "\"id\":1" -> "\"id\":0",
      "\"Barrier\"" -> "\"Walkable\"",
      "\"Barrier\"" -> "\"Water\"",
      "\"value\":0" -> "\"value\":-1",
      "\"value\":\"map\"" -> "\"value\":\" \"",
      "\"x\":0" -> "\"x\":0,\"x\":0",
      "\"name\":\"terrain\",\"type\":\"string\"" ->
        "\"name\":\"terrain\",\"type\":\"string\",\"value\":\"Walkable\"},{\"name\":\"terrain\",\"type\":\"string\""
    )
    cases.foreach { (old, invalid) =>
      val changed = source.replace(old, invalid)
      assertNotEquals(source, changed)
      assert(parse(changed).isLeft, clues(invalid))
    }
  }

  test("按路径长度限制过门落点，防止穿墙或跳至断开的区域") {
    val base = open(11, 11)
    val anchor = Tile(5, 8)
    assertEquals(TerrainGrid.flood(base, anchor, Some(2)).size, 13)
    val grid = base.copy(cells = base.cells.updated(8 * 11 + 6, Terrain.Barrier))
    val all = TerrainGrid.flood(grid, anchor, None)
    assert(all(Tile(7, 8)))
    val map = LoadedMap(scene, zone, grid, 16, "test", anchor, all - Tile(5, 7))
    val points = TerrainGrid.arrivals(map, anchor).map(_.tile)
    assert(points.contains(anchor))
    assertEquals(points.sortBy(t => (t.y, t.x)), points)
    assert(!points.contains(Tile(7, 8)))
    assert(!points.contains(Tile(5, 7)))
    assertEquals(PathFinder.acrossMap(grid, anchor, Tile(7, 8)).map(_.size), Some(4))
    assert(!TerrainGrid.adjacent(Tile(Int.MinValue, 0), Tile(Int.MaxValue, 0)))
    assertEquals(TerrainGrid.distance(Tile(Int.MinValue, 0), Tile(Int.MaxValue, 0)), 4294967295.0)
  }

  private final case class Sample(
    name: String, grid: Vector[Vector[Terrain]], from: Tile, radius: Int, visible: Set[String]
  )
  private given Decoder[Sample] = deriveDecoder[Sample]

  test("十组固定的前后端共用视野样例，含 Bresenham 取舍方向不同的斜线") {
    val samples = JsonConventions.decodeStrict[Vector[Sample]](Files.readString(vectors))
      .fold(e => fail(e.getMessage), identity)
    assertEquals(samples.size, 10)
    samples.foreach { sample =>
      val grid = WalkGrid(sample.grid.head.size, sample.grid.size, sample.grid.flatten, Map.empty)
      val actual = Vision.visible(grid, sample.from, sample.radius).map(t => s"${t.x},${t.y}")
      assertEquals(actual, sample.visible, sample.name)
      for
        x <- 0 until grid.width
        y <- 0 until grid.height
        t = Tile(x, y)
      do assertEquals(Vision.clearRay(grid, sample.from, t), Vision.clearRay(grid, t, sample.from))
    }
  }

  test("视野包含圆周、排除越界及负半径，极大半径和墙面按格心处理") {
    val base = open(11, 11)
    val origin = Tile(0, 0)
    val visible = Vision.visible(base, origin, 10)
    assert(visible(Tile(6, 8)) && !visible(Tile(7, 8)))
    assertEquals(Vision.visible(base, Tile(1, 1), Int.MaxValue).size, 121)
    assert(Vision.visible(base, Tile(-1, 0), 10).isEmpty)
    assert(Vision.visible(base, origin, -1).isEmpty)
    assert(!Vision.clearRay(base, origin, Tile(11, 1)))
    val wall = base.copy(cells = base.cells.updated(1, Terrain.OpaqueBarrier))
    assert(Vision.clearRay(wall, origin, Tile(1, 0)))
    assert(!Vision.clearRay(wall, origin, Tile(2, 0)))
    assert(!TerrainGrid.walkable(wall, Tile(1, 0)))
  }

  test("可见性、起终点、路径预算和门分别受约束，平局先选较小的 y 和 x") {
    val line = open(42, 1)
    val seen = line.cells.indices.map(x => Tile(x, 0)).toSet
    val origin = Tile(0, 0)
    assertEquals(PathFinder.find(line, origin, origin, seen, 0), Some(Nil))
    assertEquals(PathFinder.find(line, origin, origin, Set.empty, 0), None)
    assertEquals(PathFinder.find(line, origin, Tile(40, 0), seen, 40).map(_.size), Some(40))
    assertEquals(PathFinder.find(line, origin, Tile(41, 0), seen, 40), None)
    assertEquals(PathFinder.find(line, origin, Tile(3, 0), seen - Tile(2, 0), 40), None)
    assertEquals(PathFinder.acrossMap(line.copy(portals = Map(door.entrance -> door)),
      origin, Tile(3, 0)), None)
    assertEquals(PathFinder.acrossMap(open(2, 2), origin, Tile(1, 1)), Some(List(Tile(1, 0), Tile(1, 1))))
  }

  test("枚举三乘三网格全部障碍分布，用独立广搜核对最短路") {
    val origin = Tile(0, 0)
    val goal = Tile(2, 2)
    for mask <- 0 until 512 do
      val cells = Vector.tabulate(9) { i =>
        if (mask & (1 << i)) == 0 then Terrain.Walkable else Terrain.Barrier
      }
      val grid = WalkGrid(3, 3, cells, Map.empty)
      val distance = (0 to 8).find(budget => TerrainGrid.flood(grid, origin, Some(budget))(goal))
      val path = PathFinder.acrossMap(grid, origin, goal)
      assertEquals(path.map(_.size), distance, clues(mask))
      path.foreach { p =>
        assertEquals(p.last, goal)
        assert((origin :: p).zip(p).forall((a, b) => TerrainGrid.adjacent(a, b)))
        assert(p.forall(TerrainGrid.walkable(grid, _)))
      }
  }
