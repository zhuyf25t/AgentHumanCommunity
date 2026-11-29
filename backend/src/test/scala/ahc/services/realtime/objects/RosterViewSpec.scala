package ahc.services.realtime.objects

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.{AvatarView, Controller, GameRules, Pos}

import java.util.UUID

class RosterViewSpec extends munit.FunSuite:
  private def avatar(id: Long, x: Double, y: Double): AvatarView =
    AvatarView(AccountId(new UUID(0, id)), Pos(x, y), Controller.Human)

  test("R1 rectangular bounds include both edges and exclude positions just outside") {
    val viewer = Pos(40.5, 30.5)
    val corner = avatar(1, 56.5, 40.5)
    val opposite = avatar(2, 24.5, 20.5)
    val besideViewer = avatar(3, viewer.x, viewer.y)
    val beyondX = avatar(4, 56.51, viewer.y)
    val beyondY = avatar(5, viewer.x, 20.49)
    val others = List(corner, beyondX, besideViewer, beyondY, opposite)
    assertEquals(RosterView.visible(viewer, others, GameRules.default), List(corner, besideViewer, opposite))
  }

  test("R2 gone contains only accounts previously visible and now absent") {
    val x = avatar(1, 0, 0)
    val y = avatar(2, 1, 0)
    val newcomer = avatar(3, 2, 0)
    assertEquals(RosterView.gone(Set(x.accountId, y.accountId), List(y)), List(x.accountId))
    assertEquals(RosterView.gone(Set(x.accountId, y.accountId), List(y, newcomer)), List(x.accountId))
  }
