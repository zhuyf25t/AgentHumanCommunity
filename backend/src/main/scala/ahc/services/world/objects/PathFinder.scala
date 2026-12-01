package ahc.services.world.objects

import scala.annotation.tailrec
import scala.collection.mutable

object PathFinder: // [FROZEN]
  private val directions = List((0, -1), (1, 0), (0, 1), (-1, 0), (1, -1), (1, 1), (-1, 1), (-1, -1))
  private val diagonalCost = math.sqrt(2.0)

  private def cost(straight: Long, diagonal: Long): Double =
    straight + diagonal * diagonalCost

  private final class Node(
      val tile: Tile,
      val steps: Int,
      val diagonals: Int,
      goal: Tile,
      val parent: Option[Node]
  ):
    private val dx = math.abs(goal.x - tile.x)
    private val dy = math.abs(goal.y - tile.y)
    val remainingSteps = math.max(dx, dy)
    private val remainingDiagonals = math.min(dx, dy)
    private val remainingStraight = remainingSteps - remainingDiagonals
    private val straight = steps - diagonals

    val g = cost(straight, diagonals)
    val h = cost(remainingStraight, remainingDiagonals)
    val f = cost(straight.toLong + remainingStraight, diagonals.toLong + remainingDiagonals)

    def dominates(other: Node): Boolean = steps <= other.steps && g <= other.g

  private val openOrder: Ordering[Node] =
    Ordering.by[Node, (Double, Double, Int, Int)](node => (node.f, node.h, node.tile.y, node.tile.x)).reverse

  /** 从 from 所在格到 to 的最短 8 邻接路径（不切角、确定性），不含起点格；超过 maxSteps 或不可达 → None；from 格 = to → Some(Nil)。 */
  def find(grid: WalkGrid, from: Tile, to: Tile, maxSteps: Int): Option[List[Tile]] =
    if from == to then Some(Nil)
    else if maxSteps <= 0 || !grid.isWalkable(from) || !grid.isWalkable(to) then None
    else
      val start = new Node(from, 0, 0, to, None)
      val open = mutable.PriorityQueue.empty[Node](using openOrder)
      if start.remainingSteps <= maxSteps then open.enqueue(start)

      // 同一格只保留代价和步数均未被支配的路径，较贵但步数较少的路径仍可能在限步内到达。
      val best = mutable.Map(from -> List(start))
      while open.nonEmpty do
        val current = open.dequeue()
        if best(current.tile).contains(current) then
          if current.tile == to then return Some(pathTo(current))
          if current.steps < maxSteps then
            for (dx, dy) <- directions do
              val tile = Tile(current.tile.x + dx, current.tile.y + dy)
              val diagonal = dx != 0 && dy != 0
              val clearCorner = !diagonal ||
                (grid.isWalkable(Tile(tile.x, current.tile.y)) && grid.isWalkable(Tile(current.tile.x, tile.y)))
              if clearCorner && grid.isWalkable(tile) then
                val steps = current.steps + 1
                val diagonals = current.diagonals + (if diagonal then 1 else 0)
                val next = new Node(tile, steps, diagonals, to, Some(current))
                if next.remainingSteps <= maxSteps - steps then
                  val previous = best.getOrElse(tile, Nil)
                  if !previous.exists(_.dominates(next)) then
                    best.update(tile, next :: previous.filterNot(next.dominates))
                    open.enqueue(next)
      None

  private def pathTo(goal: Node): List[Tile] =
    @tailrec
    def collect(current: Node, path: List[Tile]): List[Tile] =
      current.parent match
        case Some(parent) => collect(parent, current.tile :: path)
        case None => path
    collect(goal, Nil)
