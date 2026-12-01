package ahc.services.world.objects

import io.circe.Decoder
import io.circe.parser.decode
import java.nio.file.{Files, Path}

class VisionSpec extends munit.FunSuite:
  private case class VectorCase(name: String, grid: List[List[String]], from: Tile, radius: Int, visible: Set[String])
      derives Decoder

  private val file = Path.of("..", "contract", "test-vectors", "vision.json")
  private val vectors = decode[List[VectorCase]](Files.readString(file)).fold(throw _, identity)
  vectors.foreach { v =>
    test(v.name) {
      val grid = WalkGrid.from(v.grid.head.size, v.grid.size, v.grid.flatten.map(Terrain.valueOf))
        .fold(message => fail(message), identity)
      assertEquals(Vision.visible(grid, v.from, v.radius).map(t => s"${t.x},${t.y}"), v.visible)
    }
  }
