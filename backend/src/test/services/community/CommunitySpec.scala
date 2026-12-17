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
  private val epoch = GlobalEpoch.fromGenerated(new UUID(1L, 2L))
  private val otherEpoch = GlobalEpoch.fromGenerated(new UUID(1L, 3L))
  private val empty = GlobalWindow(epoch, 1L, Vector.empty, Map.empty)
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

  test("每隔三秒连续 20 次，提前 1 毫秒重试不重置冷却、不消耗序号") {
    val state = (0 until 20).foldLeft(empty) { (previous, i) =>
      val tick = i * 3000L
      val (next, result) = GlobalChatBuffer.append(previous, viewer, text, now.plusMillis(tick), tick)
      assertEquals(success(result).seq, i + 1L)
      val (unchanged, denied) =
        GlobalChatBuffer.append(next, viewer, text, now.plusMillis(tick + 2999), tick + 2999)
      assertEquals(denied, Left(CommandError.RateLimited(1L)))
      assertEquals(unchanged, next)
      next
    }
    assertEquals(state.lines.size, 20)
    assertEquals(state.next, 21L)
    assertEquals(state.lastSentAt, Map(viewer.account.id -> 57000L))
  }

  test("同账号并发仅一条成功，其他账号独立计时，重建后旧轮次的序号无效") {
    CommunityRuntime.resource.use { runtime =>
      def send(a: Actor) =
        runtime.window.modify(GlobalChatBuffer.append(_, a, text, now, 0L))
      for
        results <- List.fill(2)(send(viewer)).parSequence
        _ = assertEquals(results.collect { case Right(line) => line.seq }, List(1L))
        _ = assertEquals(results.collect { case Left(e) => e }, List(CommandError.RateLimited(3000L)))
        next <- send(actor(2))
        _ = assertEquals(success(next).seq, 2L)
        state <- runtime.window.get
      yield state.epoch
    }.flatMap { oldEpoch =>
      CommunityRuntime.resource.use { next =>
        next.window.get.map { initial =>
          assertNotEquals(initial.epoch, oldEpoch)
          assertEquals(initial.lines.size, 0)
          assertEquals(initial.next, 1L)
          val (state, _) = GlobalChatBuffer.append(initial, viewer, text, now, 0L)
          assertEquals(GlobalChatBuffer.lookup(state, oldEpoch, 1L), Left(CommandError.NotFound("line")))
        }
      }
    }
  }

  test("只保留最后 200 条和最近 30 分钟，消息被挤出后冷却仍独立有效") {
    val full = (1 to 201).foldLeft(empty) { (state, i) =>
      GlobalChatBuffer.append(state, actor(i), text, now, 0L)._1
    }
    assertEquals(full.lines.map(_.seq), (2L to 201L).toVector)
    assertEquals(GlobalChatBuffer.lookup(full, epoch, 1L), Left(CommandError.NotFound("line")))
    assertEquals(GlobalChatBuffer.append(full, viewer, text, now, 2000L)._2,
      Left(CommandError.RateLimited(1000L)))
    val cutoff = GlobalChatBuffer.prune(full, now.plusSeconds(1800L), 1800000L)
    assertEquals(success(GlobalChatBuffer.lookup(cutoff, epoch, 2L)).seq, 2L)
    assertEquals(cutoff.lastSentAt.size, 0)
    val past = GlobalChatBuffer.prune(full, now.plusMillis(1800001L), 1800001L)
    assertEquals(GlobalChatBuffer.lookup(past, epoch, 2L), Left(CommandError.NotFound("line")))
    val page = GlobalChatPage(epoch, full.lines.toList, GlobalSpeechGate.Allowed)
    assertEquals(success(page.asJson.as[GlobalChatPage]), page)
    val tooMany = page.copy(lines = page.lines :+ page.lines.last.copy(seq = 202L))
    assert(GlobalChatPage.checked(tooMany).isLeft)
    intercept[IllegalArgumentException](tooMany.asJson)
  }

  test("单条回执和轮询页共用正安全序号，拒绝跨代、重复、逆序及分配溢出") {
    val limit = JsonConventions.maxSafeInteger
    val first = success(GlobalChatBuffer.append(empty, viewer, text, now, 0L)._2)
    val (exhausted, last) = GlobalChatBuffer.append(empty.copy(next = limit), viewer, text, now, 0L)
    val lines = List(first, success(last))
    val page = GlobalChatPage(epoch, lines, GlobalSpeechGate.NewAccount(now))
    lines.foreach(line => assertEquals(success(line.asJson.as[GlobalLine]), line))
    assertEquals(success(page.asJson.as[GlobalChatPage]), page)
    val (unchanged, refused) = GlobalChatBuffer.append(exhausted, actor(2), text, now, 0L)
    assert(refused.isLeft)
    assertEquals(unchanged, exhausted)
    List(0L, -1L, limit + 1L).foreach { n =>
      assert(first.asJson.mapObject(_.add("seq", n.asJson)).as[GlobalLine].isLeft)
      intercept[IllegalArgumentException](first.copy(seq = n).asJson)
    }
    List(lines.reverse, List(first, first), List(first.copy(epoch = otherEpoch))).foreach { bad =>
      assert(page.asJson.mapObject(_.add("lines", bad.asJson)).as[GlobalChatPage].isLeft)
      intercept[IllegalArgumentException](page.copy(lines = bad).asJson)
    }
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
    assert(Json.obj("text" -> text.asJson, "account" -> viewer.account.id.asJson).as[GlobalSay].isLeft)
    List("0000", "d800", "dc00").foreach { code =>
      val invalid = "\\u" + code
      assert(JsonConventions.decodeStrict[GlobalSay](s"""{"text":"a${invalid}b"}""").isLeft)
      assert(JsonConventions.decodeStrict[ReportRequest](
        s"""{"account":${viewer.account.id.asJson.noSpaces},"reason":"a${invalid}b"}""").isLeft)
    }
  }

  test("举报严格区分玩家和消息目标，保留原因的内部换行和字段位置") {
    val player = ReportTarget.Player(viewer.account.id)
    val line = ReportTarget.Line(epoch, 1L)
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
      valid.mapObject(_.remove("epoch")),
      valid.mapObject(_.add("account", account)),
      valid.mapObject(_.add("account", Json.Null)),
      valid.mapObject(_.add("seq", "1".asJson)),
      valid.mapObject(_.add("seq", 0L.asJson)),
      valid.mapObject(_.add("seq", (JsonConventions.maxSafeInteger + 1L).asJson)),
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

  test("先按场景和隐身名单过滤再聚合，两人同格各计一次，单人边缘点截断") {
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
    assertEquals(CrowdCells.visible(avatars, map, Set(actor(5).account.id)),
      List(Crowd(Tile(3, 4), 2), Crowd(Tile(9, 8), 1)))
    assertEquals(CrowdCells.visible(avatars, map, Set(viewer.account.id)),
      List(Crowd(Tile(8, 8), 2), Crowd(Tile(4, 4), 1)))
    val sparse = (0 to 50).reverse.map(i => Tile(i * 8, 0)).toList
    val top = CrowdCells.summarize(sparse, 512, 8)
    assertEquals(top.map(_.center), (0 until 50).map(i => Tile(i * 8 + 4, 4)).toList)
    assert(CrowdMap.checked(CrowdMap(scene, top :+ Crowd(Tile(404, 4), 1), false)).isLeft)
  }
