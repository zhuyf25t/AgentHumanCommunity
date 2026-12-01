package ahc.services.world.objects

import ahc.services.world.objects.Terrain.{Building, Grass}

class PathFinderSpec extends munit.FunSuite:
  private def walkGrid(width: Int, height: Int, blocked: Set[Tile] = Set.empty): WalkGrid =
    val cells = for
      y <- 0 until height
      x <- 0 until width
    yield if blocked.contains(Tile(x, y)) then Building else Grass
    WalkGrid.from(width, height, cells).fold(fail(_), identity)

  private def all(grid: WalkGrid): Set[Tile] =
    (for y <- 0 until grid.height; x <- 0 until grid.width yield Tile(x, y)).toSet

  test("returns a deterministic shortest four-direction path around a wall") {
    val grid = walkGrid(7, 5, Set(Tile(3, 1), Tile(3, 2), Tile(3, 3)))
    val from = Tile(0, 2)
    val to = Tile(6, 2)
    val path = PathFinder.find(grid, from, to, all(grid), 10).getOrElse(fail("missing detour"))
    assertEquals(path.size, 10)
    assertEquals(path.last, to)
    assert((from :: path).zip(path).forall((a, b) => a.distanceTo(b) == 1 && grid.isWalkable(b)))
    assertEquals(PathFinder.find(grid, from, to, all(grid), 9), None)
    for _ <- 1 to 100 do assertEquals(PathFinder.find(grid, from, to, all(grid), 10), Some(path))
  }

  test("search rejects hidden targets and cannot take shortcuts through hidden intermediate tiles") {
    val grid = walkGrid(4, 1)
    val from = Tile(0, 0)
    val goal = Tile(3, 0)
    assertEquals(PathFinder.find(grid, from, goal, all(grid) - goal, 40), None)
    assertEquals(PathFinder.find(grid, from, goal, all(grid) - Tile(1, 0), 40), None)
    assertEquals(PathFinder.find(grid, from, from, Set(from), 0), Some(Nil))
  }

  test("rejects a surrounded walkable goal and cannot pass diagonally between walls") {
    val grid = walkGrid(3, 3, Set(Tile(0, 1), Tile(1, 0)))
    assertEquals(PathFinder.find(grid, Tile(0, 0), Tile(1, 1), all(grid), 40), None)
    assertEquals(PathFinder.find(grid, Tile(0, 0), Tile(0, 1), all(grid), 40), None)
  }

  test("moveMaxSteps permits exactly 40 orthogonal steps and rejects 41") {
    val grid = walkGrid(42, 1)
    val limit = GameRules.default.moveMaxSteps
    assertEquals(limit, 40)
    val from = Tile(0, 0)
    assertEquals(PathFinder.find(grid, from, Tile(40, 0), all(grid), limit),
      Some((1 to 40).map(Tile(_, 0)).toList))
    assertEquals(PathFinder.find(grid, from, Tile(41, 0), all(grid), limit), None)
  }
