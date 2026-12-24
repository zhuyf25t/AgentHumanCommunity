package services.chat

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import io.circe.{Decoder, Json}
import java.sql.SQLException
import java.time.Instant
import java.util.UUID
import services.chat.objects.*
import services.chat.tables.*
import services.identity.objects.*
import services.identity.tables.AccountTable
import services.social.objects.{CircleId, GroupId}
import services.system.TestDatabase
import services.system.api.Connection
import services.system.objects.{IdempotencyKey, JsonConventions, Timestamp}

final class ChatStorageSpec extends munit.CatsEffectSuite:
  override def munitIOTimeout = scala.concurrent.duration.DurationInt(180).seconds
  private val db = ResourceSuiteLocalFixture("chat storage", TestDatabase.isolated)
  override def munitFixtures = List(db)

  private def freshId[A: Decoder]: A =
    Json.fromString(UUID.randomUUID().toString).as[A].fold(e => fail(e.getMessage), identity)
  private def value[A](x: Either[String, A]): A = x.fold(msg => fail(msg), identity)
  private def seq(n: Long): MessageSeq = value(MessageSeq.parse(n))
  private val at = Timestamp.fromInstant(Instant.parse("2025-03-15T11:00:01.123Z"))

  private def run[A](f: Connection => IO[A]): IO[A] =
    db().run[A](connection => f(connection).map(Right(_))).map(_.fold(e => fail(e.toString), identity))

  private def account(connection: Connection, name: String): IO[AccountId] =
    val a = Account(freshId[AccountId], value(Email.parse(s"$name@example.invalid")), value(Handle.parse(name)))
    AccountTable.insert(connection, a, UUID.randomUUID().toString).map { inserted =>
      assert(inserted)
      a.id
    }

  test("会话表只写入私聊、圈聊或群聊的类别") {
    val cases = List(
      ConversationKind.Direct -> "direct",
      ConversationKind.InCircle(freshId[CircleId]) -> "circle",
      ConversationKind.InGroup(freshId[GroupId]) -> "group"
    )
    run { c =>
      cases.traverse_ { case (kind, expected) =>
        val id = freshId[ConversationId]
        ConversationTable.create(c, id, kind, at) *>
          c.run(Query[ConversationId, String]("SELECT kind FROM conversations WHERE id = ?").unique(id))
            .map(actual => assertEquals(actual, expected))
      }
    }
  }

  test("空会话、个人进度、系统作者、跨会话发言键与批量统计保持隔离") {
    val room = freshId[ConversationId]
    val empty = freshId[ConversationId]
    val key = freshId[IdempotencyKey]
    val body = value(MessageBody.parse("历史文本 🌱"))
    val channels = List(room, empty, room).map(_ -> ConversationKind.Direct)
    run { c =>
      for
        _ <- ConversationTableInitializer.initialize(c)
        _ <- MessageTableInitializer.initialize(c)
        _ <- ConversationClearTableInitializer.initialize(c)
        _ <- ConversationReadTableInitializer.initialize(c)
        left <- account(c, "store_left")
        right <- account(c, "store_right")
        _ <- List(room, empty).traverse_(id => ConversationTable.create(c, id, ConversationKind.Direct, at))
        locked <- ConversationTable.lock(c, room)
        initial <- MessageTable.tail(c, room)
        _ <- MessageTable.lockKey(c, left, key)
        first = Message(room, seq(1), Author.Player(left, ActorKind.Human), body, List(RiskFlag.ContainsUrl), at)
        saved <- MessageTable.insert(c, first, Some(key))
        duplicate <- MessageTable.insert(c, first.copy(conversation = empty), Some(key))
        readBack <- MessageTable.byKey(c, left, key)
        another = first.copy(seq = seq(2), author = Author.Player(left, ActorKind.Agent))
        _ <- MessageTable.insert(c, another, Some(freshId[IdempotencyKey]))
        notice = first.copy(seq = seq(3), author = Author.System, sentAt = at.plusSeconds(-1))
        _ <- MessageTable.insert(c, notice, None)
        inbox <- MessageTable.inbox(c, left, channels)
        _ <- ConversationClearTable.advance(c, left, empty, seq(999))
        actual <- ConversationClearTable.advance(c, left, room, seq(999))
        hidden <- MessageTable.inbox(c, left, channels)
        _ <- MessageTable.insert(c, first.copy(seq = seq(4), author = Author.Player(right, ActorKind.Human)), Some(key))
        _ <- ConversationReadTable.advance(c, left, room, actual)
        stale <- ConversationClearTable.advance(c, left, room, seq(1))
        cleared <- ConversationClearTable.clearedFor(c, left, List(room, room, empty))
        other <- ConversationClearTable.clearedFor(c, right, List(room, empty))
        visible <- MessageTable.inbox(c, left, channels)
        counts <- MessageTable.playerMessageCounts(c, List(room, room, empty))
        latest <- MessageTable.lastMessageAt(c, List(room, empty))
        deleted <- ConversationTable.deleteGroup(c, room)
      yield
        assert(locked && saved && !duplicate && !deleted)
        assertEquals(initial, MessageSeq.zero)
        assertEquals(readBack, Some(first))
        assertEquals(inbox, List(InboxEntry(room, ConversationKind.Direct, 3, Some(notice)),
          InboxEntry(empty, ConversationKind.Direct, 0, None)))
        assertEquals(hidden, Nil)
        assertEquals(actual, seq(3))
        assertEquals(stale, actual)
        assertEquals(cleared, Map(room -> seq(3), empty -> seq(0)))
        assert(other.isEmpty)
        assertEquals(visible.map(entry => (entry.conversation, entry.unread)), List((room, 1)))
        assertEquals(counts, Map((room, left) -> 2, (room, right) -> 1))
        assertEquals(latest, Map(room -> at))
    }
  }

  test("数据库损坏的正文、未知或空风险标记必须报错，不能静默更正") {
    val room = freshId[ConversationId]
    val key = freshId[IdempotencyKey]
    for
      id <- run { c =>
        for
          accountId <- account(c, "store_corrupt")
          _ <- ConversationTable.create(c, room, ConversationKind.Direct, at)
          msg = Message(room, seq(1), Author.Player(accountId, ActorKind.Human),
            value(MessageBody.parse("已保存")), Nil, at)
          _ <- MessageTable.insert(c, msg, Some(key))
        yield accountId
      }
      _ <- List(
        "UPDATE messages SET body = ' 前导空格' WHERE conversation_id = ?",
        "UPDATE messages SET body = '正文', flags = ARRAY['Unknown'] WHERE conversation_id = ?",
        "UPDATE messages SET flags = ARRAY[NULL]::text[] WHERE conversation_id = ?"
      ).traverse_ { statement =>
        run(c => c.run(Update[ConversationId](statement).run(room))) *>
          run(c => MessageTable.history(c, id, room, None, 20)).attempt.map {
            case Left(_: IllegalStateException) => ()
            case result => fail(s"Expected a corrupt message error, got $result")
          }
      }
    yield ()
  }

  test("消息和进度由 PostgreSQL 独立限制上下界，最大序号不产生算术溢出") {
    val room = freshId[ConversationId]
    val channel = ConversationKind.InGroup(freshId[GroupId])
    val max = JsonConventions.maxSafeInteger
    val updateRead = "UPDATE conversation_reads SET last_read_seq = ? WHERE conversation_id = ?"
    val updateClear = "UPDATE conversation_clears SET cleared_seq = ? WHERE conversation_id = ?"
    val updateMessage = "UPDATE messages SET seq = ? WHERE conversation_id = ?"
    def checkConstraint(sql: String, n: Long): IO[Unit] =
      run(c => c.run(Update[(Long, ConversationId)](sql).run((n, room)))).attempt.map {
        case Left(e: SQLException) => assertEquals(e.getSQLState, "23514")
        case result => fail(s"Expected a PostgreSQL check violation, got $result")
      }
    for
      _ <- run { c =>
        for
          id <- account(c, "store_limits")
          _ <- ConversationTable.create(c, room, channel, at)
          _ <- ConversationReadTable.advance(c, id, room, seq(0))
          _ <- ConversationClearTable.advance(c, id, room, seq(0))
          msg = Message(room, seq(max), Author.System, value(MessageBody.parse("最后一条")), Nil, at)
          _ <- MessageTable.insert(c, msg, None)
          preview <- MessageTable.inbox(c, id, List(room -> channel))
          read <- ConversationReadTable.advance(c, id, room, seq(max))
          clear <- ConversationClearTable.advance(c, id, room, seq(max))
        yield
          assertEquals(preview.map(_.unread), List(Int.MaxValue))
          assertEquals(read, seq(max))
          assertEquals(clear, seq(max))
      }
      _ <- List(updateRead, updateClear, updateMessage).traverse_(checkConstraint(_, max + 1L))
      _ <- List(updateRead, updateClear).traverse_(checkConstraint(_, -1L))
      _ <- checkConstraint(updateMessage, 0L)
      deleted <- run(c => ConversationTable.deleteGroup(c, room))
      tail <- run(c => MessageTable.tail(c, room))
    yield
      assert(deleted)
      assertEquals(tail, seq(0))
  }
