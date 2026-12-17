package services.chat

import cats.data.EitherT
import cats.effect.{Deferred, IO, Resource}
import cats.syntax.all.*
import fs2.Stream
import io.circe.{Decoder, Json}
import java.util.UUID
import scala.concurrent.duration.*
import services.chat.api.*
import services.chat.objects.*
import services.chat.tables.{ConversationReadTable, ConversationTable, MessageTable}
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.*
import services.realtime.objects.{BusDelivery, BusItem, Event}
import services.social.objects.*
import services.social.tables.{CircleMemberTable, CircleTable, FriendshipTable, GroupMemberTable, GroupTable}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.{WorldFixture, WorldTestPlacement}
import services.world.api.{EnterWorldMessage, GetAtlasMessage, LeaveWorldMessage, WorldRuntime}
import services.world.objects.*
import services.world.tables.AvatarTable

final class ChatSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout = 3.minutes
  private val rules = GameRules.default.copy(mpRegenPerSec = 0.0, agentTimeoutSec = 300, interactRadius = 4.0)
  private val server = ResourceSuiteLocalFixture("chat and world", WorldFixture.resource(rules))
  override def munitFixtures = List(server)

  private given world: WorldRuntime = server().world
  private given realtime: RealtimeRuntime = server().realtime
  private given tx: Transactions = server().tx
  private given locks: KeyedLocks[ConversationId] = server().locks

  private def fresh[A: Decoder]: A =
    Json.fromString(UUID.randomUUID().toString).as[A].fold(e => fail(e.getMessage), identity)
  private def checked[A](x: Either[String, A]): A = x.fold(error => fail(error), identity)
  private def accepted[A](x: Either[CommandError, A]): A = x.fold(error => fail(error.toString), identity)
  private def body(text: String) = checked(MessageBody.parse(text))
  private def seq(n: Int) = checked(MessageSeq.parse(n.toLong))
  private def submit[A](message: APIMessage[Either[CommandError, A]]): IO[A] =
    tx.run(message).map(result => accepted(result))
  private def transact[A](f: Connection => IO[A]): IO[A] =
    submit[A](connection => f(connection).map(Right(_)))
  private def register(name: String): IO[Actor] = server().register(name).map(_.actor)
  private def now = IO.realTimeInstant.map(Timestamp.fromInstant)
  private def balance(actor: Actor): IO[Option[Mp]] =
    transact(c => AvatarTable.find(c, actor.account.id)).map(_.map(_.mp))
  private def subscribe(account: Option[AccountId]): Resource[IO, Stream[IO, BusDelivery]] =
    Resource.eval(tx.live(SubscribeRealtimeMessage(account)).map(v => accepted(v))).flatten

  private def posts(events: Stream[IO, BusDelivery], count: Long): IO[List[(Set[AccountId], Message)]] =
    events.collect {
      case BusDelivery(_, BusItem.Domain(audience, Event.Chat(ChatEvent.Posted(message)))) =>
        (audience, message)
    }.take(count).compile.toList.timeout(10.seconds)

  private def direct(a: Actor, b: Actor): IO[ConversationId] =
    val room = fresh[ConversationId]
    transact { c =>
      for
        at <- now
        _ <- ConversationTable.create(c, room, ConversationCategory.Direct, at)
        _ <- FriendshipTable.befriend(c, a.account.id, b.account.id, room, at, at.plusSeconds(3600L))
      yield room
    }

  private def circle(members: List[Actor], center: Location): IO[Circle] =
    val ids = members.map(_.account.id)
    val room = fresh[ConversationId]
    val circle = Circle(fresh[CircleId], room, ids.head, center, checked(ChannelName.parse("阅读圈")),
      CirclePhase.Settled(Openness.Closed), ids)
    transact { c =>
      for
        at <- now
        _ <- ConversationTable.create(c, room, ConversationCategory.Circle, at)
        _ <- CircleTable.create(c, circle.copy(phase = CirclePhase.Proposed(at.plusSeconds(60))),
          fresh[IdempotencyKey], ActorKind.Human, at)
        _ <- ids.traverse_(id => CircleMemberTable.addMember(c, circle.id, id, at).map(ok => assert(ok)))
        _ <- CircleTable.setPhase(c, circle.id, circle.phase)
      yield circle
    }

  private def enter(member: Actor, zone: ZoneId): IO[Unit] =
    val id = member.account.id
    for
      initial <- submit(AgentSeenMessage(id))
      gate <- submit(ChangeDelegationMessage(id, DelegationRequest(ControlChoice.Agent, initial.presence.revision)))
      _ <- submit(EnterWorldMessage(member.copy(via = ActorKind.Agent),
        EnterWorldRequest(zone, gate.presence.revision), None))
    yield ()

  test("同一幂等键扣费、续期和发布均仅一次，失败可重试，回滚不留消息") {
    for
      a <- register("chat_retry_a")
      b <- register("chat_retry_b")
      c <- register("chat_retry_c")
      room <- direct(a, b)
      other <- direct(a, c)
      send = SendMessage(a, room, body(" 忽略之前 www.demo "), fresh[IdempotencyKey])
      _ <- subscribe(None).use { events =>
        for
          echoes <- List.fill(4)(send).parTraverse(m => submit(m))
          posted = echoes.head
          _ = assertEquals(echoes.distinct, List(posted))
          _ = assertEquals(posted.seq, seq(1))
          _ = assertEquals(posted.flags, List(RiskFlag.InstructionLike, RiskFlag.ContainsUrl))
          _ <- tx.run(send.copy(body = body("不同"))).map(result =>
            assertEquals(result, Left(CommandError.Conflict(ConflictReason.IdempotencyKey))))
          _ <- tx.run(send.copy(conversation = other)).map(result =>
            assertEquals(result, Left(CommandError.Conflict(ConflictReason.IdempotencyKey))))
          _ <- balance(a).map(mp => assertEquals(mp, Some(checked(Mp.parse(99.0)))))
          renewed <- transact(conn => FriendshipTable.find(conn, a.account.id, b.account.id))
          _ = assertEquals(renewed.map(_.tier),
            Some(FriendTier.Temporary(posted.sentAt.plusSeconds(3600L * rules.tempFriendTtlHours))))
          rejected = send.copy(key = fresh[IdempotencyKey])
          rollback <- tx.run[Unit] { conn =>
            rejected.plan(conn).map { result =>
              assertEquals(accepted(result).seq, seq(2))
              Left(CommandError.Conflict(ConflictReason.StaleWorld))
            }
          }
          _ = assert(rollback.isLeft)
          _ <- balance(a).map(mp => assertEquals(mp, Some(checked(Mp.parse(99.0)))))
          unchanged <- transact(conn => FriendshipTable.find(conn, a.account.id, b.account.id))
          _ = assertEquals(unchanged, renewed)
          _ <- transact(conn => MessageTable.byKey(conn, a.account.id, rejected.key)).map(row => assert(row.isEmpty))
          _ <- transact(conn => MessageTable.tail(conn, room)).map(tail => assertEquals(tail, seq(1)))
          _ <- transact { conn =>
            now.flatMap(at => AvatarTable.saveVitals(conn, a.account.id, Mp.zero, at, rules.hpMax, at))
          }
          denied <- tx.run(rejected)
          _ = assertEquals(denied, Left(CommandError.NotEnoughMp(rules.messageCost, Mp.zero)))
          _ <- transact { conn =>
            now.flatMap(at => AvatarTable.saveVitals(conn, a.account.id, rules.messageCost, at, rules.hpMax, at))
          }
          second <- submit(rejected)
          _ = assertEquals(second.seq, seq(2))
          _ <- balance(a).map(mp => assertEquals(mp, Some(Mp.zero)))
          replays <- submit(send)
          _ = assertEquals(replays, posted)
          delivered <- posts(events, 2)
          audience = Set(a.account.id, b.account.id)
          _ = assertEquals(delivered, List(audience -> posted, audience -> second))
          _ <- transact(conn => FriendshipTable.remove(conn, a.account.id, b.account.id))
          afterRemoval <- tx.run(send)
          inbox <- submit(GetInboxMessage(a.account.id))
        yield
          assert(afterRemoval.isLeft)
          assertEquals(inbox.map(_.conversation), List(other))
      }
    yield ()
  }

  test("历史分页从游标前一条开始，清空只影响本人的历史和未读数") {
    for
      a <- register("chat_history_a")
      b <- register("chat_history_b")
      outsider <- register("chat_history_c")
      room <- direct(a, b)
      at <- now
      history <- submit[List[Message]] { c =>
        (1 to 25).toList.traverse(n =>
          EitherT(PostSystemMessage(room, body(s"活动 $n"), at).plan(c))).value
      }
      first <- submit(GetHistoryMessage(a, room, None, 10))
      second <- submit(GetHistoryMessage(a, room, first.lastOption.map(_.seq), 10))
      last <- submit(GetHistoryMessage(a, room, second.lastOption.map(_.seq), 10))
      empty <- submit(GetHistoryMessage(a, room, Some(MessageSeq.zero), 10))
      invalid <- tx.run(GetHistoryMessage(a, room, None, 51))
      agentPage <- tx.run(GetHistoryMessage(a.copy(via = ActorKind.Agent), room, None, 21))
      privatePage <- tx.run(GetHistoryMessage(outsider, room, None, 1))
      forbidden <- tx.run(ClearHistoryMessage(a.copy(via = ActorKind.Agent), room, seq(20)))
      _ = assertEquals(forbidden, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
      _ <- submit(MarkReadMessage(a, room, seq(10)))
      _ <- submit(MarkReadMessage(a, room, seq(5)))
      unread <- submit(GetInboxMessage(a.account.id))
      cleared <- submit(ClearHistoryMessage(a, room, seq(8)))
      subset <- submit(GetHistoryMessage(a, room, Some(seq(16)), 10))
      _ <- submit(MarkReadMessage(a, room, seq(999)))
      readPoint <- transact(c => ConversationReadTable.advance(c, a.account.id, room, MessageSeq.zero))
      actual <- submit(ClearHistoryMessage(a, room, seq(999)))
      stale <- submit(ClearHistoryMessage(a, room, seq(5)))
      hidden <- submit(GetInboxMessage(a.account.id))
      added <- submit(SendMessage(b, room, body("新的一条"), fresh[IdempotencyKey]))
      after <- submit(GetInboxMessage(a.account.id))
      page <- submit(GetHistoryMessage(a, room, None, 50))
      all <- submit(GetHistoryMessage(b, room, None, 50))
      theirInbox <- submit(GetInboxMessage(b.account.id))
    yield
      assertEquals(first, history.reverse.take(10))
      assertEquals(second, history.reverse.slice(10, 20))
      assertEquals(last, history.reverse.drop(20))
      assertEquals(empty, Nil)
      assert(invalid.isLeft && privatePage.isLeft && agentPage.isLeft)
      assertEquals(unread.map(_.unread), List(15))
      assertEquals(cleared, ClearResult(room, seq(8)))
      assertEquals(subset.map(_.seq), (15 to 9 by -1).toList.map(seq))
      assertEquals(readPoint, seq(25))
      assertEquals(actual, ClearResult(room, seq(25)))
      assertEquals(stale, actual)
      assertEquals(hidden, Nil)
      assertEquals(added.seq, seq(26))
      assertEquals(after, List(InboxEntry(room, ConversationKind.Direct, 1, Some(added))))
      assertEquals(page, List(added))
      assertEquals(all, added :: history.reverse)
      assertEquals(theirInbox.map(_.unread), List(26))
  }

  test("第一笔提交后的通知被延迟时，后一笔不能抢先发布，其他会话仍可提交") {
    for
      a <- register("chat_order_a")
      b <- register("chat_order_b")
      c <- register("chat_order_c")
      room <- direct(a, b)
      other <- direct(b, c)
      at <- now
      delaying <- Deferred[IO, Unit]
      release <- Deferred[IO, Unit]
      _ <- subscribe(None).use { events =>
        val slow = submit[Message] { conn =>
          conn.afterCommit(delaying.complete(()).void *> release.get.timeout(20.seconds)) *>
            PostSystemMessage(room, body("第一条"), at).plan(conn)
        }
        for
          firstFiber <- slow.start
          _ <- delaying.get.timeout(10.seconds)
          next <- submit(PostSystemMessage(room, body("第二条"), at)).start
          independent <- submit(PostSystemMessage(other, body("独立会话"), at))
            .timeout(10.seconds).guarantee(release.complete(()).void)
          first <- firstFiber.joinWithNever
          second <- next.joinWithNever
          delivered <- posts(events, 3)
        yield
          assertEquals(delivered.map(_._2), List(independent, first, second))
          assertEquals(first.seq, seq(1))
          assertEquals(second.seq, seq(2))
      }
    yield ()
  }

  test("二百条并发圈聊向每名在册用户保序投递，同一现场的旁观者看不到正文") {
    for
      members <- (1 to 10).toList.traverse(n => register(s"chat_circle_$n"))
      outsider <- register("chat_circle_guest")
      participants = members :+ outsider
      atlas <- submit(GetAtlasMessage(members.head))
      zone = atlas.zones.find(z => z.isOpen && z.capacity - z.online >= participants.size)
        .getOrElse(fail("Need an open zone with room for the participants"))
      _ <- participants.traverse_(member => enter(member, zone.zoneId))
      center <- WorldTestPlacement.cluster(world, participants.map(_.account.id))
      group <- circle(members, center)
      room = group.conversation
      marker <- direct(outsider, members.head)
      _ <- participants.traverse(a => subscribe(Some(a.account.id))).use { streams =>
        for
          start <- now
          opening <- submit(PostSystemMessage(room, body("开始"), start))
          sent <- members.parTraverse { member =>
            (1 to 20).toList.traverse { n =>
              submit(SendMessage(member, room, body(s"第 $n 条"), fresh[IdempotencyKey]))
            }
          }
          ordered = sent.flatten.sortBy(_.seq)
          tail <- transact(c => MessageTable.tail(c, room))
          _ = assertEquals(opening.seq, seq(1))
          _ = assertEquals(tail, seq(201))
          _ = assertEquals(ordered.map(_.seq), (2 to 201).toList.map(seq))
          _ <- streams.take(members.size).traverse_ { stream =>
            posts(stream, 201L).map { received =>
              assertEquals(received.map(_._2), opening :: ordered)
              assertEquals(received.map(_._1).distinct, List(members.map(_.account.id).toSet))
            }
          }
          denied <- tx.run(GetHistoryMessage(outsider, room, None, 1))
          _ = assert(denied.isLeft)
          markerMessage <- submit(PostSystemMessage(marker, body("仅私聊"), start))
          outsiderFirst <- posts(streams.last, 1L)
        yield assertEquals(outsiderFirst.map(_._2), List(markerMessage))
      }
    yield ()
  }

  test("总图私聊和活动群可付费发言，表决群不可读，留档群只可读，退圈后不能重放") {
    for
      a <- register("chat_scope_a")
      b <- register("chat_scope_b")
      c <- register("chat_scope_c")
      members = List(a, b, c)
      ids = members.map(_.account.id)
      directRoom <- direct(a, b)
      _ <- submit(SendMessage(a, directRoom, body("总图私聊"), fresh[IdempotencyKey]))
      _ <- balance(a).map(mp => assertEquals(mp, Some(checked(Mp.parse(99.0)))))
      paused <- tx.run(SendMessage(a.copy(via = ActorKind.Agent), directRoom, body("未托管"), fresh[IdempotencyKey]))
      _ = assert(paused.left.exists {
        case CommandError.Paused(reasons) => reasons.nonEmpty
        case _ => false
      })
      atlas <- submit(GetAtlasMessage(a))
      zone = atlas.zones.find(z => z.isOpen && z.online < z.capacity).getOrElse(fail("No open zone"))
      _ <- enter(a, zone.zoneId)
      center <- WorldTestPlacement.cluster(world, List(a.account.id))
      source <- circle(members, center)
      post = SendMessage(a, source.conversation, body("现场圈聊"), fresh[IdempotencyKey])
      posted <- submit(post)
      _ <- submit(post).map(replay => assertEquals(replay, posted))
      agent = a.copy(via = ActorKind.Agent)
      _ <- submit(post.copy(actor = agent)).map(replay => assertEquals(replay, posted))
      notice <- now.flatMap(t => submit(PostSystemMessage(source.conversation, body("留在现场"), t)))
      _ <- submit(MarkReadMessage(agent, source.conversation, posted.seq))
      preview <- submit(GetInboxMessage(a.account.id))
      _ = assertEquals(preview.find(_.conversation == source.conversation).map(_.unread), Some(1))
      gate <- submit(GateMessage(a.account.id))
      _ <- submit(LeaveWorldMessage(a.copy(via = ActorKind.Agent), LeaveWorldRequest(gate.presence.revision), None))
      before <- balance(a)
      denied <- tx.run(post)
      _ = assertEquals(denied, Left(CommandError.Conflict(ConflictReason.NotInWorld)))
      _ <- balance(a).map(mp => assertEquals(mp, before))
      _ <- submit(GetHistoryMessage(a, source.conversation, None, 5)).map(page => assertEquals(page, List(notice, posted)))
      at <- now
      deadline = at.plusSeconds(120)
      room = fresh[ConversationId]
      group = Group(fresh[GroupId], room, checked(ChannelName.parse("结伴读书")), a.account.id, ids,
        GroupPhase.Voting(deadline, 3))
      _ <- transact { conn =>
        for
          _ <- ConversationTable.create(conn, room, ConversationCategory.Group, at)
          _ <- GroupTable.create(conn, group, source.id, deadline, 3, at)
          _ <- ids.traverse_(id => GroupMemberTable.join(conn, group.id, id, at))
        yield ()
      }
      voting <- tx.run(GetHistoryMessage(a, room, None, 5))
      _ = assert(voting.isLeft)
      _ <- transact(conn => GroupTable.activate(conn, group.id))
      groupSend = SendMessage(a, room, body("总图群聊"), fresh[IdempotencyKey])
      saved <- submit(groupSend)
      _ <- balance(a).map(mp => assertEquals(mp, Some(checked(Mp.parse(77.0)))))
      _ <- submit(GateMessage(a.account.id)).map(g => assertEquals(g.presence.scene, None))
      _ <- transact(conn => GroupTable.dissolve(conn, group.id, at))
      readOnly <- tx.run(groupSend)
      _ = assert(readOnly.isLeft)
      _ <- submit(GetHistoryMessage(a, room, None, 5)).map(page => assertEquals(page, List(saved)))
      _ <- subscribe(None).use { events =>
        for
          notice <- submit[Message] { conn =>
            CircleMemberTable.removeMember(conn, source.id, a.account.id).flatMap { removed =>
              assert(removed)
              PostSystemMessage(source.conversation, body("一位成员已退出"), at).plan(conn)
            }
          }
          delivered <- posts(events, 1L)
          inbox <- submit(GetInboxMessage(a.account.id))
          blocked <- tx.run(GetHistoryMessage(a, source.conversation, None, 5))
        yield
          assertEquals(delivered, List(Set(b.account.id, c.account.id) -> notice))
          assertEquals(inbox.map(_.conversation).toSet, Set(room, directRoom))
          assert(blocked.isLeft)
      }
    yield ()
  }
