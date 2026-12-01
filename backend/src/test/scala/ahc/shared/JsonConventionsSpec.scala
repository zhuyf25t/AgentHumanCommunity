package ahc.shared

import ahc.services.chat.objects.ChatTypes.MessageBody
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.world.objects.{AvatarView, Controller, Facing, Tile, SelfStatus}
import ahc.services.world.objects.WorldTypes.Hp
import ahc.shared.SharedTypes.{Mp, Timestamp}
import io.circe.{Encoder, Json, Printer}
import io.circe.parser.parse
import io.circe.syntax.*
import java.time.Instant
import java.util.UUID

class JsonConventionsSpec extends munit.FunSuite:
  private def jsonCase[A: Encoder](name: String, value: A, expected: String): Unit =
    test(name) {
      val printer = Printer.noSpacesSortKeys
      assertEquals(printer.print(value.asJson), printer.print(parse(expected).fold(throw _, identity)))
    }

  jsonCase[CommandError]("Unauthenticated", CommandError.Unauthenticated, """{"kind":"Unauthenticated"}""")
  jsonCase[CommandError]("NotEnoughMp", CommandError.NotEnoughMp(Mp(15), Mp(3)),
    """{"kind":"NotEnoughMp","required":15.0,"current":3.0}""")
  jsonCase[CommandError]("Paused", CommandError.Paused(List(Blocker.NoWorldPage, Blocker.HumanControl)),
    """{"kind":"Paused","blockers":["NoWorldPage","HumanControl"]}""")
  jsonCase[Controller]("Human", Controller.Human, """{"kind":"Human"}""")
  jsonCase[Controller]("Agent", Controller.Agent(Hp(80)), """{"kind":"Agent","hp":80}""")
  jsonCase[ActorKind]("ActorKind.Agent", ActorKind.Agent, "\"Agent\"")
  jsonCase("whole seconds", Timestamp.parse("2026-01-02T03:04:05Z").toOption.get, "\"2026-01-02T03:04:05.000Z\"")
  jsonCase("submilliseconds", Timestamp.fromInstant(Instant.parse("2026-01-02T03:04:05.123456Z")), "\"2026-01-02T03:04:05.123Z\"")

  test("Handle validates during decode") {
    assert(Json.fromString("AB").as[Handle].isLeft)
    assertEquals(Json.fromString("ab_1").as[Handle].map(_.value), Right("ab_1"))
  }

  test("MessageBody strips control and zero-width characters") {
    assertEquals(Json.fromString(" Hello\u200b\u0007 ").as[MessageBody].map(_.value), Right("Hello"))
  }

  test("HTTP printer omits empty optional fields") {
    val avatar = AvatarView(AccountId(new UUID(0, 2)), Tile(0, 0), Facing.S, Controller.Human)
    val output = ApiJson.jsonPrinter.print(SelfStatus(avatar, Mp(100), None, None).asJson)
    assert(!output.contains("socialCooldownUntil"))
    assert(!output.contains("route"))
    assert(!output.contains("null"))
  }
