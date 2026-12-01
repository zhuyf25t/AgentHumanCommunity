package ahc.services.agent.objects

import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.{Circle, CirclePhase, Openness}
import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId}
import ahc.services.world.objects.{AvatarView, Controller, GameRules, Pos, Tile, WalkGrid}
import ahc.services.world.objects.Terrain.*
import ahc.shared.SharedTypes.Timestamp

import java.time.Instant
import java.util.UUID

class ViewRenderSpec extends munit.FunSuite:
  private val deadline = Timestamp.fromInstant(Instant.EPOCH)
  private val proposed = CirclePhase.Proposed(deadline)
  private val forming = CirclePhase.Forming(deadline)
  private val settled = CirclePhase.Settled(Openness.Open)
  private val name = ChannelName.parse("测试圈").fold(reason => fail(reason), identity)
  private val grid = WalkGrid.from(5, 5, List(
    Water, Building, Trees,    Path,     Grass,
    Road,  Plaza,    Water,    Grass,    Grass,
    Grass, Grass,    Water,    Building, Water,
    Grass, Grass,    Grass,    Grass,    Grass,
    Grass, Grass,    Grass,    Grass,    Grass
  )).fold(reason => fail(reason), identity)

  private def circle(id: Long, x: Int, y: Int, phase: CirclePhase): Circle =
    val creator = AccountId(new UUID(0, id))
    Circle(CircleId(new UUID(1, id)), ConversationId(new UUID(2, id)), creator, Tile(x, y), name, phase, List(creator))

  test("O18 renders a tile-centered rectangle with fixed overlay priority") {
    val rules = GameRules.default.copy(viewHalfWidth = 2, viewHalfHeight = 1)
    val self = Pos(1.8, 1.2)
    val agent = Controller.Agent(rules.hpMax)
    val others = List(
      AvatarView(AccountId(new UUID(0, 1)), Pos(0.4, 1.7), Controller.Human),
      AvatarView(AccountId(new UUID(0, 2)), Pos(0.9, 1.1), agent),
      AvatarView(AccountId(new UUID(0, 3)), Pos(1.3, 1.9), agent),
      AvatarView(AccountId(new UUID(0, 4)), Pos(2.1, 1.2), Controller.Human),
      AvatarView(AccountId(new UUID(0, 5)), Tile(4, 1).center, agent)
    )
    val circles = List(
      circle(1, 0, 1, proposed),
      circle(2, 1, 1, proposed),
      circle(3, 2, 1, forming),
      circle(4, 3, 1, CirclePhase.Dissolved),
      circle(5, 0, 2, settled),
      circle(6, 0, 2, forming),
      circle(7, 0, 2, proposed),
      circle(8, 1, 2, settled),
      circle(9, 1, 2, forming),
      circle(10, 2, 2, settled),
      circle(11, 3, 3, proposed)
    )

    val view = ViewRender.render(grid, self, others, circles, rules)
    assertEquals(view.origin, Tile(-1, 0))
    assertEquals(view.rows, List(" ~##.", " A@H.", " PGY#"))
    assertEquals(ViewRender.render(grid, self, others.reverse, circles.reverse, rules), view)
  }

  test("O18 uses the default dimensions and returns the exact ten legend entries") {
    val view = ViewRender.render(grid, Tile(4, 4).center, Nil, Nil, GameRules.default)

    assertEquals(view.origin, Tile(-12, -6))
    assertEquals(view.rows.map(_.length), List.fill(21)(33))
    assertEquals(view.rows(10)(16), '@')
    assertEquals(view.rows(7).slice(12, 17), "..~..")
    assertEquals(view.legend, Map(
      "@" -> "自己",
      "A" -> "Agent 托管的角色",
      "H" -> "人类操控的角色",
      "P" -> "待接受的圈心（虚线绿圈）",
      "G" -> "凝固中的圈心（绿圈）",
      "Y" -> "黄圈圈心",
      "~" -> "水面，不可走",
      "#" -> "障碍，不可走",
      "." -> "可走",
      " " -> "地图外"
    ))
  }
