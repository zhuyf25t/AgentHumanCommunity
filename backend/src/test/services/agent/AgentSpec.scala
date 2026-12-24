package services.agent

import io.circe.Json
import io.circe.syntax.*
import java.time.Instant
import java.util.UUID
import services.agent.objects.*
import services.agent.utils.*
import services.chat.objects.*
import services.identity.objects.*
import services.social.objects.*
import services.system.objects.*
import services.world.objects.*

final class AgentSpec extends munit.FunSuite:
  private def right[E, A](value: Either[E, A]): A = value.fold(e => fail(e.toString), identity)
  private def id(n: Long) = new UUID(0L, n)
  private val author = right(Handle.parse("author"))
  private val hen = right(Handle.parse("hen"))
  private val room = ConversationId.fromGenerated(id(1))
  private val another = ConversationId.fromGenerated(id(2))
  private val at = Timestamp.fromInstant(Instant.EPOCH)
  private val label = ConversationLabel.InGroup(right(ChannelName.parse("Reading")))
  private val key = IdempotencyKey.fromGenerated(id(3))
  private def line(n: Int, text: String = "text") =
    Line(right(MessageSeq.parse(n.toLong)), Some((author, ActorKind.Human)),
      right(MessageBody.parse(text)), List(RiskFlag.InstructionLike))

  test("群聊的普通发言与点名都逐条入信箱，同一时刻按序号区分") {
    val ordinary = AgentEvent.Said(room, label, line(1, "在吗"))
    val named = AgentEvent.Said(room, label, line(2, "@hen！"))
    val first = AgentBuffer.append(EventBuffer(), ordinary, at)
    assertEquals(first.recent.map(_.event), Vector[AgentEvent](ordinary))
    val next = AgentBuffer.append(first, named, at)
    assertEquals(next.recent.map(_.event), Vector[AgentEvent](ordinary, named))
    assertEquals(next.recent.map(_.seq), Vector(1L, 2L))
    val item = line(2, "@hen！")
    assertEquals(right(item.asJson.as[Line]), item)
    assert(item.asJson.mapObject(_.remove("via")).as[Line].isLeft)
  }

  test("展示标签区分私聊、圈聊与群聊，邀请直接按自身分支编码") {
    val name = right(ChannelName.parse("Reading"))
    for who <- List(ConversationLabel.Dm(author), ConversationLabel.InCircle(name), label) do
      val event: AgentEvent = AgentEvent.Said(room, who, line(1))
      val encoded = event.asJson
      assertEquals(encoded.hcursor.get[ConversationLabel]("label"), Right(who))
      assertEquals(encoded.as[AgentEvent], Right(event))
    val brief: InviteBrief = InviteBrief.Acquaint(author, 10)
    assertEquals(brief.asJson.hcursor.get[String]("kind"), Right("Acquaint"))
    assertEquals(brief.asJson.as[InviteBrief], Right(brief))
  }

  test("按完整编号识别消息目标，拒绝缩写、混合字段及错误动作类型") {
    assertEquals(right(Json.fromString(room.toString).as[AgentTarget]),
      AgentTarget.Id(room))
    assertEquals(right(Json.fromString(another.toString).as[AgentTarget]),
      AgentTarget.Id(another))
    assert(Json.fromString(room.toString.take(8)).as[AgentTarget].isLeft)
    val answer: AgentAction = AgentAction.Answer(author, accept = true)
    assertEquals(answer.asJson.as[AgentAction], Right(answer))
    val removed = Json.obj("kind" -> "ToCircle".asJson, "circle" -> id(6).asJson)
    assert(answer.asJson.mapObject(_.add("to", removed)).as[AgentAction].isLeft)
    val say: AgentAction = AgentAction.Say(AgentTarget.Id(room), line(1).text, key)
    assertEquals(right(say.asJson.as[AgentAction]), say)
    assert(say.asJson.mapObject(_.add("expected", Json.Null)).as[AgentAction].isLeft)
    val greet: AgentAction = AgentAction.Acquaint(author, key)
    assertEquals(right(greet.asJson.as[AgentAction]), greet)
    assertEquals(greet.asJson.asObject.get.keys.toSet, Set("kind", "to", "key"))
    assert(greet.asJson.mapObject(_.add("opening", Json.fromString("Hello"))).as[AgentAction].isLeft)
    assert(greet.asJson.mapObject(_.add("opening", Json.Null)).as[AgentAction].isLeft)
    assert(greet.asJson.mapObject(_.add("accept", Json.True)).as[AgentAction].isLeft)
  }

  test("选项按码点、原文控制码与规范化后的唯一性检查") {
    def check(xs: List[String], q: String = "question") = AgentAction.checkAsk(AgentAction.Ask(q, xs))
    assert(check(List("one")).isLeft)
    assert(check(List("1", "2", "3", "4")).isRight)
    assert(check(List("1", "2", "3", "4", "5")).isLeft)
    assert(check(List("1", " 1 ")).isLeft)
    assert(check(List("1", "🚀" * 20), "🚀" * 140).isRight)
    assert(check(List("1", "🚀" * 21)).isLeft)
    assert(check(List("1", "2"), "🚀" * 141).isLeft)
    val nul = 0.toChar.toString
    assert(check(List("1", "2" + nul)).isLeft)
    assert(check(List("1", "2"), nul + "x").isLeft)
    assert(AgentAction.checkReason("  ").isLeft)
    assertEquals(AgentAction.checkReason(" reason "), Right("reason"))
    val ask = OwnerAsk(AskId.fromGenerated(id(9)), "q", List("1", "2"), at, at)
    assert(OwnerAsk.checked(ask).isLeft)
  }

  test("换路保留视野，换场清空视野，十秒内防抖不延长期限") {
    val first = right(AvatarRevision.parse("a" * 32))
    val second = right(AvatarRevision.parse("b" * 32))
    val seen = AgentBuffer.sight(EventBuffer(), first, Set(hen, author), at)
    val hidden = AgentBuffer.sight(seen, first, Set(hen), at.plusSeconds(1))
    val back = AgentBuffer.sight(hidden, first, Set(hen, author), at.plusSeconds(9))
    val left = AgentBuffer.sight(back, first, Set(hen), at.plusSeconds(10))
    assertEquals(left.recent.map(_.event), Vector[AgentEvent](AgentEvent.Approached(author),
      AgentEvent.Approached(hen), AgentEvent.Left(author)))
    val blank = AgentBuffer.sight(left, second, Set.empty, at.plusSeconds(11))
    assertEquals(blank.sightSince, Some(second))
    assert(blank.lastSight.isEmpty && blank.visible.isEmpty)
    assertEquals(blank.cursor, 3L)
    assertEquals(AgentBuffer.sight(blank, second, Set(hen), at.plusSeconds(12)).cursor, 4L)
  }

  test("设置严格解码，双零额度不能被推荐值替换") {
    val defaults = AgentSettings.recommended
    val zero = defaults.copy(circles = right(CircleRate.parse(0)), greets = right(GreetRate.parse(0)))
    assertEquals(right(zero.asJson.as[AgentSettings]), zero)
    assert(!CircleRate.permits(zero.circles, 0) && !GreetRate.permits(zero.greets, 0))
    assert(!CircleRate.permits(defaults.circles, 2) && GreetRate.permits(defaults.greets, 4))
    val settings = defaults.asJson
    for bad <- List(Json.fromInt(-1), Json.fromInt(31), Json.fromString("5"), Json.fromBigDecimal(BigDecimal("0.5"))) do
      assert(settings.mapObject(_.add("greets", bad)).as[AgentSettings].isLeft)
    assert(settings.mapObject(_.add("circles", Json.fromInt(11))).as[AgentSettings].isLeft)
    assert(settings.mapObject(_.add("extra", Json.True)).as[AgentSettings].isLeft)
  }

  test("过期邀请与他人邀请排除，剩余正毫秒向上取整") {
    val me = right(Json.fromString(id(1).toString).as[AccountId])
    val peer = right(Json.fromString(id(2).toString).as[AccountId])
    val request = Invitation(peer, me, InvitationSubject.Acquaint, Some(at.plusMillis(1)))
    val names = Map(peer -> author)
    assertEquals(AgentBriefs.invite(request, names, at), Some(InviteBrief.Acquaint(author, 1)))
    assertEquals(AgentBriefs.invite(request, names, at.plusMillis(1)), None)
    assertEquals(AgentBriefs.invite(request, Map.empty, at), None)
    val rel = Relations(Nil, Nil, Nil, List(request), Nil, Nil)
    assertEquals(AgentTargets.room(AgentTarget.Person(author), rel, names),
      Left(CommandError.Conflict(ConflictReason.PendingAcquaint)))
    assertEquals(AgentBriefs.tie(peer, rel), Tie.Pending)
    assertEquals(AgentBriefs.tie(peer, rel.copy(blocked = List(peer))), Tie.Blocked)
    assert(AgentTargets.byHandle(author, Set(me), names).isLeft)
  }
