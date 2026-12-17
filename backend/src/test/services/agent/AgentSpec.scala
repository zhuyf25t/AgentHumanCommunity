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
  private val place = ChatPlace.InGroup(right(ChannelName.parse("Reading")))
  private val key = IdempotencyKey.fromGenerated(id(3))
  private def line(n: Int, text: String = "text") =
    Line(right(MessageSeq.parse(n.toLong)), Some((author, ActorKind.Human)),
      right(MessageBody.parse(text)), List(RiskFlag.InstructionLike))

  test("私聊与完整点名立即通知，前缀、系统和自己的消息不会立即通知") {
    def wake(where: ChatPlace, item: Line) =
      AgentTriage.classify(hen, TriageContext.Chat(room, where, item))
    val dm = ChatPlace.Dm(author)
    assertEquals(wake(dm, line(1)), Wake.Now(AgentEvent.Said(room, dm, line(1))))
    val normal = line(2, "@henry @hen_2")
    assertEquals(wake(place, normal), Wake.Batch(room, place, normal))
    val named = line(3, "@henry @hen！")
    assertEquals(wake(place, named), Wake.Now(AgentEvent.Said(room, place, named)))
    assertEquals(wake(place, named.copy(author = Some((hen, ActorKind.Human)))), Wake.Ignore)
    assertEquals(wake(dm, named.copy(author = None)), Wake.Ignore)
    assertEquals(right(named.asJson.as[Line]), named)
    assert(named.asJson.mapObject(_.remove("via")).as[Line].isLeft)
  }

  test("批次独立，满六十秒先发布旧批次，超长批次保留后二十行") {
    val seven = (1 to 7).toList.map(n => line(n))
    val first = AgentBuffer.batch(EventBuffer(), room, place, seven, at)
    val second = AgentBuffer.batch(first, another, place, seven, at.plusSeconds(1))
    val next = AgentBuffer.batch(second, room, place, List(line(8)), at.plusSeconds(60))
    assertEquals(next.recent.map(_.event), Vector[AgentEvent](AgentEvent.Digest(room, place, seven, 0)))
    assertEquals(next.batches(room).lines, Vector(line(8)))
    assertEquals(next.batches(another).count, 7)
    assertEquals(AgentBuffer.flush(next, at.plusSeconds(61)).cursor, 2L)
    val large = (1 to 25).toList.map(n => line(n))
    val sent = AgentBuffer.batch(EventBuffer(), another, place, large, at)
    assertEquals(sent.recent.map(_.event),
      Vector[AgentEvent](AgentEvent.Digest(another, place, large.takeRight(20), 5)))
    assertEquals(sent.batches.size, 0)
    val full = AgentBuffer.batch(first, room, place, List(line(8)), at.plusMillis(59999L))
    assertEquals(full.cursor, 1L)
    assertEquals(full.batches.size, 0)
  }

  test("按完整编号识别消息目标，拒绝缩写、混合字段及错误动作类型") {
    assertEquals(right(Json.fromString(room.toString).as[AgentTarget[ConversationId]]),
      AgentTarget.Id[ConversationId](room))
    assertEquals(right(Json.fromString(another.toString).as[AgentTarget[ConversationId]]),
      AgentTarget.Id[ConversationId](another))
    assert(Json.fromString(room.toString.take(8)).as[AgentTarget[ConversationId]].isLeft)
    assert(Json.fromString(room.toString).as[AgentTarget[AgentTarget.Invited]].isLeft)
    val circle = right(Json.fromString(id(6).toString).as[CircleId])
    val target = Json.obj("kind" -> "ToCircle".asJson, "circle" -> circle.asJson)
    assert(target.as[AgentTarget[AgentTarget.Invited]].isRight)
    assert(target.mapObject(_.add("group", circle.asJson)).as[AgentTarget[AgentTarget.Invited]].isLeft)
    val say: AgentAction = AgentAction.Say(AgentTarget.Id(room), line(1).text, key)
    assertEquals(right(say.asJson.as[AgentAction]), say)
    assert(say.asJson.mapObject(_.add("expected", Json.Null)).as[AgentAction].isLeft)
    val greet: AgentAction = AgentAction.Greet(author, key, None)
    assertEquals(right(greet.asJson.as[AgentAction]), greet)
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
    val first = right(WorldRevision.parse("a" * 32))
    val second = right(WorldRevision.parse("b" * 32))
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

  test("邀人回执只存结果，不回放原视图，不接受损坏状态") {
    val error = CommandError.NotFound("handle")
    val success = InviteReplay.encode(Right(()))
    assertEquals(InviteReplay.decode(success), Right(Right(())))
    assertEquals(InviteReplay.decode(InviteReplay.encode(Left(error))), Right(Left(error)))
    assert(InviteReplay.decode(success.mapObject(_.add("body", Json.True))).isLeft)
    assert(InviteReplay.decode(Json.obj("kind" -> "Rejected".asJson)).isLeft)
    assert(InviteReplay.decode(Json.obj("kind" -> "Other".asJson)).isLeft)
    assertEquals(InviteReplay.decode(AgentView(None, Nil, Nil, Nil, Nil, Nil).asJson), Right(Right(())))
    val first = right(Json.fromString(id(1).toString).as[CircleId])
    val later = right(Json.fromString(id(2).toString).as[CircleId])
    assertNotEquals(InviteReplay.fingerprint(AgentAction.InviteTo(hen, first)),
      InviteReplay.fingerprint(AgentAction.InviteTo(hen, later)))
  }
