package ahc.services.world.objects

import ahc.services.world.objects.Terrain.{Building, Grass}

class PathFinderSpec extends munit.FunSuite:
  private def walkGrid(width: Int, height: Int, blocked: Set[Tile] = Set.empty): WalkGrid =
    val cells = for
      y <- 0 until height
      x <- 0 until width
    yield if blocked.contains(Tile(x, y)) then Building else Grass
    WalkGrid.from(width, height, cells).fold(fail(_), identity)

  private val wallStart = Tile(0, 2)
  private val wallGoal = Tile(6, 2)
  private val wallGrid = walkGrid(7, 5, Set(Tile(3, 1), Tile(3, 2), Tile(3, 3)))
  private val wallRoute = List(Tile(1, 1), Tile(2, 0), Tile(3, 0), Tile(4, 0), Tile(5, 1), wallGoal)

  private def travelCost(from: Tile, path: List[Tile]): Double =
    (from :: path).zip(path).map { (start, end) => start.center.distanceTo(end.center) }.sum

  test("M1 returns five straight steps on open ground") {
    val goal = Tile(5, 0)
    val expected = (1 to 5).map(x => Tile(x, 0)).toList
    assertEquals(PathFinder.find(walkGrid(6, 1), Tile(0, 0), goal, 48), Some(expected))
  }

  test("M1 takes the minimum-cost detour around a wall") {
    val path = PathFinder.find(wallGrid, wallStart, wallGoal, 48).getOrElse(fail("expected a wall detour"))
    assertEquals(path, wallRoute)
    assertEqualsDouble(travelCost(wallStart, path), 2 + 4 * math.sqrt(2.0), 1e-9)
  }

  test("M1 returns no path to a surrounded walkable target") {
    val grid = walkGrid(5, 5, Set(Tile(2, 1), Tile(3, 2), Tile(2, 3), Tile(1, 2)))
    assertEquals(PathFinder.find(grid, Tile(0, 0), Tile(2, 2), 48), None)
  }

  test("M1 returns an empty path when the start equals the goal") {
    val tile = Tile(0, 0)
    assertEquals(PathFinder.find(walkGrid(1, 1), tile, tile, 0), Some(Nil))
  }

  test("M1 rejects a diagonal between two obstacles and detours around either obstacle") {
    val start = Tile(0, 0)
    val goal = Tile(1, 1)
    val east = Tile(1, 0)
    val south = Tile(0, 1)
    assertEquals(PathFinder.find(walkGrid(2, 2, Set(east, south)), start, goal, 48), None)
    assertEquals(PathFinder.find(walkGrid(2, 2, Set(east)), start, goal, 48), Some(List(south, goal)))
    assertEquals(PathFinder.find(walkGrid(2, 2, Set(south)), start, goal, 48), Some(List(east, goal)))
  }

  test("M1 selects the same wall detour for 100 identical searches") {
    val paths = List.fill(100)(PathFinder.find(wallGrid, wallStart, wallGoal, 48))
    assertEquals(paths, List.fill(100)(Some(wallRoute)))
  }

  test("M2 accepts 48 straight steps and rejects 49") {
    val grid = walkGrid(50, 1)
    val start = Tile(0, 0)
    val expected = (1 to 48).map(x => Tile(x, 0)).toList
    assertEquals(PathFinder.find(grid, start, Tile(48, 0), 48), Some(expected))
    assertEquals(PathFinder.find(grid, start, Tile(49, 0), 48), None)
  }

  test("M2 accepts 48 diagonal steps and rejects 49") {
    val grid = walkGrid(50, 50)
    val start = Tile(0, 0)
    val expected = (1 to 48).map(i => Tile(i, i)).toList
    assertEquals(PathFinder.find(grid, start, Tile(48, 48), 48), Some(expected))
    assertEquals(PathFinder.find(grid, start, Tile(49, 49), 48), None)
  }

  test("M2 takes a higher-cost route when the cheaper path uses too many steps") {
    val rows = List(".#......", "........", "....#...", "...#....", "...#..##", "...#....", "......#.", ".....#..")
    val blocked = for
      (row, y) <- rows.zipWithIndex
      (cell, x) <- row.zipWithIndex
      if cell == '#'
    yield Tile(x, y)
    val grid = walkGrid(8, 8, blocked.toSet)
    val start = Tile(0, 0)
    val goal = Tile(7, 7)
    val cheaper = PathFinder.find(grid, start, goal, 14).getOrElse(fail("expected a 14-step route"))
    val shorter = PathFinder.find(grid, start, goal, 13).getOrElse(fail("expected a 13-step route"))
    assertEquals(cheaper.size, 14)
    assertEquals(shorter.size, 13)
    assertEqualsDouble(travelCost(start, cheaper), 14.0, 1e-9)
    assertEqualsDouble(travelCost(start, shorter), 10 + 3 * math.sqrt(2.0), 1e-9)
    assertEquals(PathFinder.find(grid, start, goal, 12), None)
  }

  test("M3 includes horizontal and vertical view boundaries and excludes points beyond them") {
    val viewer = Pos(20.5, 15.5)
    val rules = GameRules.default
    for sign <- List(-1, 1) do
      assert(ViewRect.contains(viewer, viewer.copy(x = viewer.x + sign * 16), rules))
      assert(!ViewRect.contains(viewer, viewer.copy(x = viewer.x + sign * 16.01), rules))
      assert(ViewRect.contains(viewer, viewer.copy(y = viewer.y + sign * 10), rules))
      assert(!ViewRect.contains(viewer, viewer.copy(y = viewer.y + sign * 10.01), rules))
    assert(ViewRect.contains(viewer, Pos(viewer.x + 16, viewer.y + 10), rules))
  }
