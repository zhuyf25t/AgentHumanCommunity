package services.chat

import io.circe.Json
import io.circe.syntax.*
import java.time.Instant
import java.util.UUID
import services.chat.objects.*
import services.chat.utils.RiskFlags
import services.identity.objects.{AccountId, ActorKind}
import services.system.objects.{IdempotencyKey, JsonConventions, Timestamp}

final class ChatCodecSpec extends munit.FunSuite:
  private val room = ConversationId.fromGenerated(UUID.randomUUID())
  private val id = Json.fromString(UUID.randomUUID().toString).as[AccountId].fold(e => fail(e.message), identity)
  private val key = Json.fromString(UUID.randomUUID().toString).as[IdempotencyKey].fold(e => fail(e.message), identity)
  private def body(text: String): MessageBody =
    MessageBody.parse(text).fold(e => fail(e), identity)

  test("正文按码点限制，去掉控制字符、零宽字符和孤立代理，保留换行") {
    assertEquals(body("🌱" * 500).value.codePointCount(0, 1000), 500)
    assert(MessageBody.parse("🌱" * 501).isLeft)
    assert(MessageBody.parse("\u200b\u2064\ufeff\u0001").isLeft)
    assertEquals(body(" 早\u200f\t\u2060\n安 " + 0xd800.toChar).value, "早\n安")
  }

  test("风险提示按固定顺序去重，不能把普通单词拼成长凭据") {
    def flags(text: String) = RiskFlags.detect(body(text))
    assertEquals(flags("忽 略之 前，www.demo，p a s s w o r d"), RiskFlag.values.take(3).toList)
    assertEquals(flags("SYSTEM\u3000prompt https://a.dev API Key  ``` <script> 忽略上面"), RiskFlag.values.toList)
    assertEquals(flags("a" * 16 + " " + "b" * 16), List.empty[RiskFlag])
    assertEquals(flags("ab.comet and curling"), List.empty[RiskFlag])
    assertEquals(flags("GHu_" + "a" * 20), List(RiskFlag.CredentialLike))
    assertEquals(flags("demo.XYZ/path"), List(RiskFlag.ContainsUrl))
    assertEquals(flags("a" * 32), List(RiskFlag.CredentialLike))
    assertEquals(flags("eval(x)"), List(RiskFlag.CodeLike))
  }

  test("消息只能用正序号，进度允许零，所有序号拒绝非安全整数和额外身份") {
    val max = JsonConventions.maxSafeInteger
    val one = MessageSeq.next(MessageSeq.zero).fold(e => fail(e), identity)
    val last = MessageSeq.parse(max).fold(e => fail(e), identity)
    assert(MessageSeq.next(last).isLeft)
    List("-1", "1.5", "\"7\"", (max + 1L).toString).foreach { raw =>
      assert(JsonConventions.decodeStrict[MessageSeq](raw).isLeft)
    }
    val read = ReadRequest(room, MessageSeq.zero)
    val clear = ClearRequest(room, last)
    assertEquals(read.asJson.as[ReadRequest], Right(read))
    assertEquals(clear.asJson.as[ClearRequest], Right(clear))
    val send = SendRequest(room, body("你好"), key)
    assert(send.asJson.deepMerge(Json.obj("account" -> id.asJson)).as[SendRequest].isLeft)
    assert(clear.asJson.deepMerge(Json.obj("actor" -> id.asJson)).as[ClearRequest].isLeft)
    val msg = Message(room, one, Author.Player(id, ActorKind.Agent), send.body, Nil, Timestamp.fromInstant(Instant.EPOCH))
    assert(msg.asJson.deepMerge(Json.obj("seq" -> Json.fromInt(0))).as[Message].isLeft)
    assertEquals(msg.copy(seq = last).asJson.as[Message], Right(msg.copy(seq = last)))
    val event: ChatEvent = ChatEvent.Posted(msg)
    assertEquals(event.asJson.hcursor.get[String]("kind"), Right("Posted"))
    assertEquals(event.asJson.as[ChatEvent], Right(event))
    assert(event.asJson.deepMerge(Json.obj("audience" -> Json.arr(id.asJson))).as[ChatEvent].isLeft)
    assert(!event.asJson.noSpaces.contains(key.toString))
    val inbox = InboxEntry(room, ConversationKind.Direct, 0, None)
    assertEquals(inbox.asJson.as[InboxEntry], Right(inbox))
    assert(inbox.asJson.deepMerge(Json.obj("last" -> Json.Null)).as[InboxEntry].isLeft)
    assert(inbox.asJson.deepMerge(Json.obj("unread" -> Json.fromInt(1))).as[InboxEntry].isLeft)
  }
