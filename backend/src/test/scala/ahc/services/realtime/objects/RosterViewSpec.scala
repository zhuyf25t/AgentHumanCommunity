package ahc.services.realtime.objects

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.{AvatarView, Controller, Facing, Tile}

import java.util.UUID

class RosterViewSpec extends munit.FunSuite:
  private def avatar(id: Long, x: Int, y: Int): AvatarView =
    AvatarView(AccountId(new UUID(0, id)), Tile(x, y), Facing.S, Controller.Human)

  test("R1 includes only avatars on visible tiles and preserves their order") {
    val center = avatar(1, 20, 20)
    val hidden = avatar(2, 21, 20)
    val edge = avatar(3, 20, 30)
    val distant = avatar(4, 20, 31)
    assertEquals(RosterView.visible(Set(center.tile, edge.tile), List(edge, hidden, distant, center)), List(edge, center))
  }

  test("R2 gone contains only accounts previously visible and now absent") {
    val x = avatar(1, 0, 0)
    val y = avatar(2, 1, 0)
    val newcomer = avatar(3, 2, 0)
    assertEquals(RosterView.gone(Set(x.accountId, y.accountId), List(y)), List(x.accountId))
    assertEquals(RosterView.gone(Set(x.accountId, y.accountId), List(y, newcomer)), List(x.accountId))
  }
