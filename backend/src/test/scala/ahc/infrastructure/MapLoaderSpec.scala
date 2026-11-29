package ahc.infrastructure

import ahc.services.world.api.WorldApi
import ahc.services.world.objects.{GameRules, MapMeta, Terrain, Tile, WorldInfo}
import cats.effect.IO
import doobie.Transactor
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import munit.CatsEffectSuite

class MapLoaderSpec extends CatsEffectSuite:
  private val auditorium = Path.of("../assets/map/m0-auditorium.tmj")
  private val small =
    """{
      |  "orientation":"orthogonal", "infinite":false, "width":3, "height":2,
      |  "tilewidth":16, "tileheight":16,
      |  "layers":[{"type":"tilelayer","name":"terrain","width":3,"height":2,"data":[15,10,15,10,10,15]}],
      |  "tilesets":[{"firstgid":10,"tiles":[
      |    {"id":0,"properties":[{"name":"terrain","type":"string","value":"Water"},{"name":"walkable","type":"bool","value":false}]},
      |    {"id":5,"properties":[{"name":"terrain","type":"string","value":"Grass"},{"name":"walkable","type":"bool","value":true}]}
      |  ]}],
      |  "properties":[
      |    {"name":"version","type":"string","value":"tiny"},
      |    {"name":"spawnX","type":"int","value":0}, {"name":"spawnY","type":"int","value":0},
      |    {"name":"attribution","type":"string","value":"© 地图作者"}
      |  ]
      |}""".stripMargin

  test("A3 auditorium metadata, seven terrain counts, bounds and live WorldInfo") {
    MapLoader.load(auditorium).flatMap { map =>
      val world = AppConfig.load.flatMap { config =>
        val db = config.db
        val xa = Transactor.fromDriverManager[IO]("org.postgresql.Driver", db.url, db.user, db.password, None)
        WorldApi.live(map, xa)
      }
      world.flatMap(_.info).map { info =>
        val expected = MapMeta("m0-auditorium-20261129", 100, 75, 16, Tile(61, 35),
          "© OpenStreetMap contributors (ODbL)")
        assertEquals(map.meta, expected)
        assertEquals(info, WorldInfo(expected, GameRules.default))
        import Terrain.*
        assertEquals(map.grid.counts, Map(
          Grass -> 2992, Terrain.Path -> 1372, Road -> 0, Plaza -> 232,
          Building -> 1187, Trees -> 1186, Water -> 531
        ))
        assertEquals(map.grid.terrainAt(Tile(50, 37)), Some(Building))
        assert(map.grid.isWalkable(Tile(61, 35)))
        assertEquals(map.grid.terrainAt(Tile(-1, 0)), None)
        assert(!map.grid.isWalkable(Tile(100, 0)))
      }
    }
  }

  test("tileset metadata maps sparse local tile IDs relative to firstgid") {
    val map = MapLoader.parse(small).fold(reason => fail(reason), identity)
    assertEquals(map.grid.terrainAt(Tile(0, 0)), Some(Terrain.Grass))
    assertEquals(map.grid.terrainAt(Tile(1, 0)), Some(Terrain.Water))
  }

  private val failures = Seq(
    "orientation" -> small.replace("orthogonal", "isometric"),
    "square tile size" -> small.replace("\"tileheight\":16", "\"tileheight\":8"),
    "terrain layer" -> small.replace("\"name\":\"terrain\",\"width\"", "\"name\":\"water\",\"width\""),
    "tileset walkability" -> small.replace("\"value\":false", "\"value\":true"),
    "unknown gid" -> small.replace("[15,10,15", "[11,10,15"),
    "required map property" -> small.replace("\"name\":\"version\"", "\"name\":\"label\""),
    "unwalkable spawn" -> small.replace("\"name\":\"spawnX\",\"type\":\"int\",\"value\":0",
      "\"name\":\"spawnX\",\"type\":\"int\",\"value\":1")
  )

  private def rejection(json: String): String =
    MapLoader.parse(json).fold(identity, _ => fail("invalid map was accepted"))

  failures.foreach { (name, json) =>
    test(s"A4 rejects $name") { assert(rejection(json).trim.nonEmpty) }
  }

  test("the seven validation failures are distinguishable and report the earliest stage") {
    val reasons = failures.map { (name, json) =>
      val reason = rejection(json)
      println(s"$name -> $reason")
      reason
    }
    assertEquals(reasons.distinct.size, failures.size)
    val twoFailures = failures.head._2.replace("\"tileheight\":16", "\"tileheight\":8")
    assertEquals(rejection(twoFailures), reasons.head)
  }

  test("malformed JSON, infinite maps, external tilesets and reserved gids are rejected") {
    val invalid = Seq(
      "{",
      small.replace("\"infinite\":false", "\"infinite\":true"),
      small.replace("\"firstgid\":10,\"tiles\"", "\"firstgid\":10,\"source\":\"outside.tsx\",\"tiles\""),
      small.replace("[15,10,15", "[0,10,15"),
      small.replace("[15,10,15", "[536870912,10,15"),
      small.replace("[15,10,15", "[2147483663,10,15")
    )
    invalid.foreach(json => assert(rejection(json).trim.nonEmpty))
  }

  test("load surfaces the parser reason as IllegalArgumentException") {
    val nonMap = Path.of("../contract/test-vectors/ws-frames.json")
    for
      json <- IO.blocking(Files.readString(nonMap, StandardCharsets.UTF_8))
      result <- MapLoader.load(nonMap).attempt
    yield result match
      case Left(e: IllegalArgumentException) => assertEquals(e.getMessage, rejection(json))
      case Left(other) => fail(s"unexpected load failure: $other")
      case Right(_) => fail("non-map input was loaded")
  }
