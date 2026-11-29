package ahc.services.realtime.objects

import ahc.shared.ApiJson
import io.circe.{Decoder, Encoder, Json}
import io.circe.parser.parse
import io.circe.syntax.*
import java.nio.file.{Files, Paths}

class FramesSpec extends munit.FunSuite:
  private val vectors = parse(Files.readString(Paths.get("../contract/test-vectors/ws-frames.json"))).fold(throw _, identity)
  private def cases(group: String): List[Json] = vectors.hcursor.get[List[Json]](group).fold(throw _, identity)
  private def roundTrip[A: Decoder: Encoder](input: Json): Json =
    val output = input.as[A].fold(throw _, identity).asJson
    parse(ApiJson.jsonPrinter.print(output)).fold(throw _, identity)

  cases("client").zipWithIndex.foreach { (frame, i) =>
    test(s"client $i round trip") { assertEquals(roundTrip[ClientFrame](frame), frame) }
  }

  cases("server").zipWithIndex.foreach { (frame, i) =>
    test(s"server $i round trip") { assertEquals(roundTrip[ServerFrame](frame), frame) }
  }

  cases("invalid").zipWithIndex.foreach { (frame, i) =>
    test(s"invalid $i rejected by both decoders") {
      assert(frame.as[ClientFrame].isLeft)
      assert(frame.as[ServerFrame].isLeft)
    }
  }

  test("Human controller discards supplied hp") {
    val group = cases("humanWithHp")
    assertEquals(group.size, 1)
    val controller = roundTrip[ServerFrame](group.head).hcursor.downField("self").downField("avatar").downField("controller")
    assertEquals(controller.focus, Some(Json.obj("kind" -> Json.fromString("Human"))))
  }
