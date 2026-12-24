package services.community

import cats.effect.IO
import cats.syntax.all.*
import io.circe.{CursorOp, Json}
import io.circe.syntax.*
import java.time.Instant
import java.util.UUID
import services.community.api.{CommunityRuntime, GetGlobalSpeechGateMessage}
import services.community.objects.*
import services.community.utils.{CrowdCells, GlobalChatBuffer}
import services.identity.objects.{Account, AccountId, Actor, ActorKind, Email, Handle}
import services.system.objects.{CommandError, JsonConventions, Timestamp}
import services.world.objects.{AvatarView, Controller, Facing, Location, MapMeta, SceneId, Tile, ZoneId}
import sttp.tapir.Schema
import sttp.tapir.SchemaType.{SCoproduct, SProduct}

final class CommunitySpec extends munit.CatsEffectSuite:
  private def lineId(n: Long) = GlobalLineId(new UUID(5L, n))
  private val empty = GlobalWindow(Vector.empty, Map.empty)
  private val now = Timestamp.fromInstant(Instant.parse("2026-01-01T10:00:00Z"))
  private val text = success(GlobalText.parse("早安\n大家 🏫"))
  private val viewer = actor(1)

  private def success[E, A](e: Either[E, A]): A =
    e.fold(error => fail(error.toString), identity)

  private def actor(i: Int): Actor =
    val id = success(Json.fromString(new UUID(0L, i.toLong).toString).as[AccountId])
    val email = success(Email.parse(s"person$i@example.invalid"))
    Actor(Account(id, email, success(Handle.parse(s"person$i"))), ActorKind.Human)

  test("禁言优先，结束发言限制的时刻取两项限制中的较晚者") {
    val ready = now.plusSeconds(600)
    def gate(at: Long, until: Long): GlobalSpeechGate =
      GetGlobalSpeechGateMessage.evaluate(now, now.plusSeconds(at), Some(now.plusSeconds(until)))
    assertEquals(gate(300, 360), GlobalSpeechGate.Muted(ready))
    assertEquals(gate(360, 360), GlobalSpeechGate.NewAccount(ready))
    assertEquals(gate(599, 600), GlobalSpeechGate.Muted(ready))
    assertEquals(gate(600, 360), GlobalSpeechGate.Allowed)
    assertEquals(gate(600, 601), GlobalSpeechGate.Muted(now.plusSeconds(601)))
  }

  private def line(n: Long, author: Actor, tick: Long = 0L) =
    GlobalLine(lineId(n), author.account.id, author.account.handle, text, now.plusMillis(tick))

  test("每隔三秒连续发言，提前一毫秒重试不重置冷却、不写入消息") {
    val state = (0 until 20).foldLeft(empty) { (previous, i) =>
      val tick = i * 3000L
      val item = line(i, viewer, tick)
      val (next, result) = GlobalChatBuffer.append(previous, item, tick)
      assertEquals(success(result), item)
      val (unchanged, denied) =
        GlobalChatBuffer.append(next, line(100 + i, viewer, tick + 2999), tick + 2999)
      assertEquals(denied, Left(CommandError.RateLimited(1L)))
      assertEquals(unchanged, next)
      next
    }
    assertEquals(state.lines.size, 20)
    assertEquals(state.lastSentAt, Map(viewer.account.id -> 57000L))
  }

  test("同账号并发仅一条成功，其他账号独立计时") {
    CommunityRuntime.resource.use { runtime =>
      def send(item: GlobalLine) = runtime.window.modify(GlobalChatBuffer.append(_, item, 0L))
      for
        results <- List(line(1, viewer), line(2, viewer)).parTraverse(send)
        winners = results.collect { case Right(item) => item }
        _ = assertEquals(winners.size, 1)
        _ = assertEquals(results.collect { case Left(e) => e }, List(CommandError.RateLimited(3000L)))
        next <- send(line(3, actor(2)))
        state <- runtime.window.get
      yield assertEquals(state.lines.toList, winners :+ success(next))
    }
  }

  test("只保留最后 200 条和最近 30 分钟，消息被挤出后冷却仍独立有效") {
    val full = (1 to 201).foldLeft(empty) { (state, i) =>
      GlobalChatBuffer.append(state, line(i, actor(i)), 0L)._1
    }
    assertEquals(full.lines.map(_.id), (2L to 201L).map(lineId).toVector)
    assertEquals(GlobalChatBuffer.lookup(full, lineId(1)), Left(CommandError.NotFound("line")))
    assertEquals(GlobalChatBuffer.append(full, line(202, viewer), 2000L)._2,
      Left(CommandError.RateLimited(1000L)))
    val cutoff = GlobalChatBuffer.prune(full, now.plusSeconds(1800L), 1800000L)
    assertEquals(success(GlobalChatBuffer.lookup(cutoff, lineId(2))).id, lineId(2))
    assertEquals(cutoff.lastSentAt.size, 0)
    val past = GlobalChatBuffer.prune(full, now.plusMillis(1800001L), 1800001L)
    assertEquals(GlobalChatBuffer.lookup(past, lineId(2)), Left(CommandError.NotFound("line")))
    val page = GlobalChatPage(full.lines.toList, GlobalSpeechGate.Allowed)
    assertEquals(success(page.asJson.as[GlobalChatPage]), page)
    val tooMany = page.copy(lines = page.lines :+ line(202, viewer))
    assert(GlobalChatPage.checked(tooMany).isLeft)
    intercept[IllegalArgumentException](tooMany.asJson)
  }

  test("单条回执和轮询页共用消息标识，按窗口顺序返回，拒绝重复或非法标识") {
    val first = line(42, viewer)
    val page = GlobalChatPage(List(first, line(1, actor(2))), GlobalSpeechGate.NewAccount(now))
    assertEquals(success(first.asJson.as[GlobalLine]), first)
    assertEquals(success(page.asJson.as[GlobalChatPage]), page)
    List("1-2-3-4-5".asJson, Json.Null, 1.asJson, "".asJson).foreach { invalid =>
      assert(first.asJson.mapObject(_.add("id", invalid)).as[GlobalLine].isLeft)
    }
    val repeated = List(first, first.copy(from = actor(2).account.id))
    assert(page.asJson.mapObject(_.add("lines", repeated.asJson)).as[GlobalChatPage].isLeft)
    intercept[IllegalArgumentException](page.copy(lines = repeated).asJson)
  }

  test("全服正文规范化时保留内部空格和表情，拒绝不规范的已存摘录") {
    val raw = " \t甲\n\r乙" + 1.toChar + "🏫" + 0x202d.toChar + 0x202e.toChar + " "
    val parsed = success(GlobalText.parse(raw))
    assertEquals(parsed.asJson, "甲  乙🏫".asJson)
    assert(GlobalText.fromStored(raw).isLeft)
    assertEquals(success(GlobalText.fromStored("甲  乙🏫")), parsed)
    val roundTrip = new String(parsed.asJson.noSpaces.getBytes("UTF-8"), "UTF-8")
    assertEquals(success(JsonConventions.decodeStrict[GlobalText](roundTrip)), parsed)
    for bad <- List("", " \t\n", "🏫" * 201, 0.toChar +: "abc", "abc" + 0xdfff.toChar) do
      assert(GlobalText.parse(bad).isLeft)
    assert(GlobalText.parse("🏫" * 200).isRight)
    assert(Json.obj("text" -> text.asJson, "account" -> viewer.account.id.asJson).as[GlobalTextByJSON].isLeft)
    List("0000", "d800", "dc00").foreach { code =>
      val invalid = "\\u" + code
      assert(JsonConventions.decodeStrict[GlobalTextByJSON](s"""{"text":"a${invalid}b"}""").isLeft)
      assert(JsonConventions.decodeStrict[ReportRequest](
        s"""{"account":${viewer.account.id.asJson.noSpaces},"reason":"a${invalid}b"}""").isLeft)
    }
  }

  test("举报严格区分玩家和消息目标，保留原因的内部换行和字段位置") {
    val player = ReportTarget.Player(viewer.account.id)
    val line = ReportTarget.Line(lineId(1))
    val account = viewer.account.id.asJson
    val reason = "早安\n你好"
    List(player, line).foreach { t =>
      val valid = ReportRequest(t, s" $reason ")
      assertEquals(success(valid.asJson.as[ReportRequest]), ReportRequest(t, reason))
      val full = ReportRequest(t, "🏫" * 200)
      assertEquals(success(full.asJson.as[ReportRequest]), full)
      for bad <- List("", " \t\n", "🏫" * 201, "a" + 0.toChar, 0.toChar +: "b") do
        val result = valid.asJson.mapObject(_.add("reason", bad.asJson)).as[ReportRequest]
        assert(result.left.exists(_.history.contains(CursorOp.DownField("reason"))))
    }
    val valid = ReportRequest(line, reason).asJson
    List(
      valid.mapObject(_.remove("lineId")),
      valid.mapObject(_.add("account", account)),
      valid.mapObject(_.add("account", Json.Null)),
      valid.mapObject(_.add("lineId", "1".asJson)),
      valid.mapObject(_.add("lineId", 0L.asJson)),
      valid.mapObject(_.add("lineId", Json.Null)),
      valid.mapObject(_.add("excerpt", text.asJson))
    ).foreach(j => assert(j.as[ReportRequest].isLeft))
  }

  test("两种举报和全服正文的 Schema 均标注 1 至 200 个 Unicode 码点") {
    def check(s: Schema[?]): Unit =
      assertEquals(s.attribute(JsonConventions.pointsMin), Some(1))
      assertEquals(s.attribute(JsonConventions.pointsMax), Some(200))
    check(summon[Schema[GlobalText]])
    summon[Schema[ReportRequest]].schemaType match
      case coproduct: SCoproduct[?] =>
        assertEquals(coproduct.subtypes.size, 2)
        coproduct.subtypes.foreach { sub =>
          sub.schemaType match
            case product: SProduct[?] =>
              check(product.fields.find(_.name.name == "reason")
                .getOrElse(fail("missing reason schema")).schema)
            case _ => fail("missing report form")
        }
      case _ => fail("missing report alternatives")
  }

  test("资格严格区分三种 kind，禁止缺少时间、额外字段或未知类型") {
    val allowed: GlobalSpeechGate = GlobalSpeechGate.Allowed
    val muted: GlobalSpeechGate = GlobalSpeechGate.Muted(now)
    val fresh: GlobalSpeechGate = GlobalSpeechGate.NewAccount(now)
    List(allowed, muted, fresh).foreach(g => assertEquals(success(g.asJson.as[GlobalSpeechGate]), g))
    assertEquals(allowed.asJson, Json.obj("kind" -> "Allowed".asJson))
    assert(muted.asJson.mapObject(_.remove("canSpeakAt")).as[GlobalSpeechGate].isLeft)
    assert(allowed.asJson.mapObject(_.add("canSpeakAt", now.asJson)).as[GlobalSpeechGate].isLeft)
    assert(Json.obj("kind" -> "Other".asJson).as[GlobalSpeechGate].isLeft)
  }

  test("先筛选同场景的其他账号再聚合，两人同格各计一次，单人边缘点截断") {
    val scene = success(SceneId.parse("hall"))
    val other = success(SceneId.parse("outdoor"))
    val map = MapMeta(scene, success(ZoneId.parse("auditorium")), 10, 9, 32, "test")
    val avatars = List(
      AvatarView(viewer.account.id, Location(scene, Tile(1, 1)), Facing.N, Controller.Human),
      AvatarView(actor(2).account.id, Location(scene, Tile(4, 6)), Facing.S, Controller.Human),
      AvatarView(actor(3).account.id, Location(scene, Tile(8, 8)), Facing.S, Controller.Human),
      AvatarView(actor(4).account.id, Location(other, Tile(8, 8)), Facing.W, Controller.Human),
      AvatarView(actor(5).account.id, Location(scene, Tile(8, 8)), Facing.W, Controller.Human)
    )
    assertEquals(CrowdCells.others(avatars, map, actor(5).account.id),
      List(Crowd(Tile(3, 4), 2), Crowd(Tile(9, 8), 1)))
    assertEquals(CrowdCells.others(avatars, map, viewer.account.id),
      List(Crowd(Tile(8, 8), 2), Crowd(Tile(4, 4), 1)))
    val sparse = (0 to 50).reverse.map(i => Tile(i * 8, 0)).toList
    val top = CrowdCells.summarize(sparse, 512, 8)
    assertEquals(top.map(_.center), (0 until 50).map(i => Tile(i * 8 + 4, 4)).toList)
    assert(CrowdMap.checked(CrowdMap(scene, top :+ Crowd(Tile(404, 4), 1))).isLeft)
  }
