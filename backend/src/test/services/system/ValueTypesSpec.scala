package services.system

import io.circe.{Decoder, Encoder, Json}
import java.time.Instant
import scala.compiletime.testing.typeChecks
import scala.deriving.Mirror
import services.agent.objects.{AskId, CardProposalId, ChoiceIndex, CircleRate, GreetRate}
import services.chat.objects.{ConversationId, MessageBody, MessageSeq}
import services.community.objects.{GlobalText, ReportId}
import services.identity.objects.{AccountId, Handle}
import services.profile.objects.{CardAbout, CardBio, DirectorySearchTerm, DisplayName, InterestTag, SkinId}
import services.realtime.objects.{ConnectionId, DroppedCount, PilotLeaseId, TabRevision}
import services.social.objects.{ChannelName, CircleId, GroupId}
import services.system.objects.{IdempotencyKey, ReleaseId, Timestamp}
import services.world.objects.{Hp, Mp, SceneId, WalkSeq, AvatarRevision, ZoneId}
import sttp.tapir.{Codec, DecodeResult, Schema}

final class ValueTypesSpec extends munit.FunSuite:
  private def scalar[A: Decoder: Encoder: Schema](json: Json): A =
    val value = json.as[A].fold(e => fail(e.message), identity)
    assertEquals(Encoder[A].apply(value), json)
    assert(summon[Schema[A]].applyValidation(value).isEmpty)
    assert(Json.obj("value" -> json).as[A].isLeft)
    value

  private def query[A](raw: String)(using codec: Codec.PlainCodec[A]): Unit =
    codec.decode(raw) match
      case DecodeResult.Value(value) => assertEquals(codec.encode(value), raw)
      case _ => fail("Invalid query round trip")

  private def reject[A](raw: Any)(using mirror: Mirror.ProductOf[A]): Unit =
    intercept[IllegalArgumentException](mirror.fromProduct(Tuple1(raw)))

  test("同一个 UUID 可出现在不同业务中，但编号不能互换，路径参数仍为 UUID 文本") {
    val raw = "a1234567-89ab-cdef-8123-456789abcdef"
    val id = Json.fromString(raw)
    val account = scalar[AccountId](id)
    val room = scalar[ConversationId](id)
    assertEquals(account.toString, raw)
    assertEquals(room.toString, raw)
    assertEquals(Set[Product](account, room, scalar[AskId](id), scalar[CardProposalId](id),
      scalar[CircleId](id), scalar[GroupId](id), scalar[IdempotencyKey](id), scalar[PilotLeaseId](id)).size, 8)
    assert(!typeChecks("""(id: services.identity.objects.AccountId) => (id: services.chat.objects.ConversationId)"""))
    assert(typeChecks("""(id: services.identity.objects.AccountId) => (id: services.identity.objects.AccountId)"""))
    query[AccountId](raw)
    query[ConversationId](raw)
    query[IdempotencyKey](raw)
    query[PilotLeaseId](raw)
    assertEquals(ReportId.parse(raw).map(ReportId.compact), Right(raw.replace("-", "")))
    assert(Json.fromString(raw.toUpperCase(java.util.Locale.ROOT)).as[PilotLeaseId].isLeft)
    reject[ConnectionId](null)
  }

  test("文本保留各自的合法形式，清洗、字段长度和查询值不改变线上的字符串") {
    scalar[Handle](Json.fromString("user_1"))
    scalar[SkinId](Json.fromString("agent.owl"))
    scalar[ReleaseId](Json.fromString("rel-" + "a" * 64))
    scalar[AvatarRevision](Json.fromString("a" * 32))
    scalar[SceneId](Json.fromString("room-1"))
    scalar[ZoneId](Json.fromString("zone-1"))
    scalar[DisplayName](Json.fromString("林"))
    scalar[CardBio](Json.fromString(""))
    scalar[CardAbout](Json.fromString("介绍"))
    scalar[InterestTag](Json.fromString("围棋"))
    scalar[ChannelName](Json.fromString("茶社"))
    scalar[GlobalText](Json.fromString("你好"))
    scalar[MessageBody](Json.fromString("第一行\n第二行"))
    query[Handle]("user_1")
    query[DirectorySearchTerm]("Abc")
    assertEquals(GlobalText.parse("  甲\n乙 ").map(_.toString), Right("甲 乙"))
    assert(DisplayName.parse("a\u0000").isLeft)
    assert(!typeChecks("""services.identity.objects.Handle("INVALID")"""))
    assert(!typeChecks("""(h: services.identity.objects.Handle) => h.copy(value = "INVALID")"""))
    reject[Handle]("INVALID")
    reject[ChannelName](" 未去空格 ")
    reject[MessageBody]("\u200b")
    reject[GlobalText]("甲\n乙")
  }

  test("数值与时间仍用标量；不能绕过范围、精度或零序号限制") {
    scalar[CircleRate](Json.fromInt(10))
    scalar[GreetRate](Json.fromInt(30))
    scalar[ChoiceIndex](Json.fromInt(3))
    scalar[Hp](Json.fromInt(0))
    scalar[Mp](Json.fromDoubleOrNull(0.5))
    scalar[WalkSeq](Json.fromLong(1L))
    val zero = scalar[MessageSeq](Json.fromLong(0L))
    assert(MessageSeq.postedSchema.applyValidation(zero).nonEmpty)
    query[MessageSeq]("9007199254740991")
    scalar[Timestamp](Json.fromString("2026-01-01T00:00:00.000Z"))
    reject[ChoiceIndex](4)
    reject[Mp](Double.NaN)
    reject[WalkSeq](0L)
    reject[MessageSeq](9007199254740992L)
    reject[DroppedCount](-1L)
    reject[TabRevision](-1L)
    reject[Timestamp](Instant.EPOCH.plusNanos(1))
  }
