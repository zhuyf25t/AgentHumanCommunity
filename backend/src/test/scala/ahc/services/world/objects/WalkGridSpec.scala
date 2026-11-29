package ahc.services.world.objects

import ahc.services.world.objects.Terrain.*

class WalkGridSpec extends munit.FunSuite:
  test("from rejects incorrect cell counts, including overflowing dimensions") {
    assert(WalkGrid.from(2, 3, Seq(Grass)).isLeft)
    assert(WalkGrid.from(65536, 65536, Seq.empty).isLeft)
  }

  test("from rejects nonpositive width or height") {
    Seq((0, 2), (2, 0), (-1, 2), (2, -1)).foreach { (w, h) =>
      assert(WalkGrid.from(w, h, Seq.empty).isLeft)
    }
  }

  test("terrainAt uses row-major coordinates in a nonsquare grid") {
    val cells = Seq(Grass, Path, Plaza, Building, Trees, Water)
    val grid = WalkGrid.from(3, 2, cells).fold(reason => fail(reason), identity)
    for (cell, i) <- cells.zipWithIndex do
      val tile = Tile(i % 3, i / 3)
      assertEquals(grid.terrainAt(tile), Some(cell))
      assertEquals(grid.isWalkable(tile), cell.walkable)

    Seq(Tile(-1, 1), Tile(3, 0), Tile(1, -1), Tile(1, 2)).foreach { outside =>
      assertEquals(grid.terrainAt(outside), None)
      assert(!grid.isWalkable(outside))
    }
  }
