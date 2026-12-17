package services.chat.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import doobie.postgres.implicits.{liftedStringArrayType, unliftedStringArrayType}
import services.chat.objects.*
import services.identity.objects.{AccountId, ActorKind}
import services.system.api.Connection
import services.system.objects.{IdempotencyKey, Timestamp}

object MessageTable:
  private type Row =
    (ConversationId, MessageSeq, Option[AccountId], String, String, Array[Option[String]], Timestamp)
  private type Insert =
    (ConversationId, MessageSeq, Option[AccountId], String, String, Array[String], Timestamp, Option[IdempotencyKey])

  // A stored body must already be canonical. Never repair data or rerun detection on a read.
  private def decodeMessage(row: Row): IO[Message] =
    val (conversation, seq, authorId, kind, rawBody, rawFlags, sentAt) = row
    val decoded = for
      _ <- Either.cond(seq != MessageSeq.zero, (), "Invalid stored sequence")
      author <- (authorId, kind) match
        case (None, "system")     => Right(Author.System)
        case (Some(id), "human")  => Right(Author.Player(id, ActorKind.Human))
        case (Some(id), "agent")  => Right(Author.Player(id, ActorKind.Agent))
        case _                    => Left("Invalid stored author")
      body <- MessageBody.parse(rawBody)
      _ <- Either.cond(body.value == rawBody, (), "Noncanonical stored message")
      flags <- rawFlags.toList.traverse(_.toRight("Null risk flag").flatMap(RiskFlag.fromString))
      _ <- Either.cond(flags == RiskFlag.values.toList.filter(flags.contains), (), "Invalid risk flag order")
    yield Message(conversation, seq, author, body, flags, sentAt)
    IO.fromEither(decoded.leftMap(new IllegalStateException(_)))

  private val lockKeySql: String =
    """SELECT 1 FROM pg_advisory_xact_lock(
         hashtextextended('chat/send/' || ?::uuid::text || '/' || ?::uuid::text, 0)
       )"""
  def lockKey(connection: Connection, author: AccountId, key: IdempotencyKey): IO[Unit] =
    connection.run(Query[(AccountId, IdempotencyKey), Int](lockKeySql).unique((author, key))).void

  private val byKeySql: String =
    """SELECT m.conversation_id, m.seq, m.author_id, m.author_kind,
              m.body, m.flags, m.sent_at
       FROM messages m
       WHERE m.author_id = ? AND m.idempotency_key = ?"""
  def byKey(connection: Connection, author: AccountId, key: IdempotencyKey): IO[Option[Message]] =
    connection.run(Query[(AccountId, IdempotencyKey), Row](byKeySql).option((author, key)))
      .flatMap(_.traverse(decodeMessage))

  private val tailSql: String =
    """SELECT seq FROM messages WHERE conversation_id = ?
       ORDER BY seq DESC LIMIT 1"""
  def tail(connection: Connection, id: ConversationId): IO[MessageSeq] =
    connection.run(Query[ConversationId, MessageSeq](tailSql).option(id)).flatMap {
      case None                  => IO.pure(MessageSeq.zero)
      case Some(MessageSeq.zero) => IO.raiseError(new IllegalStateException("Invalid stored sequence"))
      case Some(seq)             => IO.pure(seq)
    }

  private val insertSql: String =
    """INSERT INTO messages (
         conversation_id, seq, author_id, author_kind, body, flags, sent_at, idempotency_key
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (author_id, idempotency_key) DO NOTHING"""
  def insert(connection: Connection, message: Message, key: Option[IdempotencyKey]): IO[Boolean] =
    val (author, kind) = message.author match
      case Author.System                      => (None, "system")
      case Author.Player(id, ActorKind.Human) => (Some(id), "human")
      case Author.Player(id, ActorKind.Agent) => (Some(id), "agent")
    val flags = message.flags.map(RiskFlag.toString).toArray
    val row: Insert = (message.conversation, message.seq, author, kind, message.body.value,
      flags, message.sentAt, key)
    connection.run(Update[Insert](insertSql).run(row)).map(_ == 1)

  private val historySql: String =
    """SELECT m.conversation_id, m.seq, m.author_id, m.author_kind,
              m.body, m.flags, m.sent_at
       FROM messages m
       LEFT JOIN conversation_clears k
         ON k.account_id = ? AND k.conversation_id = m.conversation_id
       WHERE m.conversation_id = ? AND m.seq > COALESCE(k.cleared_seq, 0)
         AND (?::bigint IS NULL OR m.seq < ?::bigint)
       ORDER BY m.seq DESC LIMIT ?"""
  def history(
    connection: Connection, account: AccountId, id: ConversationId, before: Option[MessageSeq], limit: Int
  ): IO[List[Message]] =
    connection.run(
      Query[(AccountId, ConversationId, Option[MessageSeq], Option[MessageSeq], Int), Row](historySql)
        .to[List]((account, id, before, before, limit))
    ).flatMap(_.traverse(decodeMessage))

  private val inboxSql: String =
    """SELECT c.id,
              LEAST(2147483647, GREATEST(0, COALESCE(m.seq, 0)
                - GREATEST(COALESCE(r.last_read_seq, 0), COALESCE(k.cleared_seq, 0))))::int,
              m.conversation_id, m.seq, m.author_id, m.author_kind,
              m.body, m.flags, m.sent_at
       FROM conversations c
       LEFT JOIN conversation_reads r ON r.conversation_id = c.id AND r.account_id = ?
       LEFT JOIN conversation_clears k ON k.conversation_id = c.id AND k.account_id = ?
       LEFT JOIN LATERAL (
         SELECT conversation_id, seq, author_id, author_kind, body, flags, sent_at
         FROM messages WHERE conversation_id = c.id ORDER BY seq DESC LIMIT 1
       ) m ON true
       WHERE c.id = ANY(?::uuid[]) AND (k.cleared_seq IS NULL OR m.seq > k.cleared_seq)
       ORDER BY m.sent_at DESC NULLS LAST, c.id"""
  def inbox(
    connection: Connection, account: AccountId, readable: List[(ConversationId, ConversationKind)]
  ): IO[List[InboxEntry]] =
    val channels = readable.toMap
    if channels.isEmpty then IO.pure(Nil)
    else connection.run(
      Query[(AccountId, AccountId, List[ConversationId]), (ConversationId, Int, Option[Row])](inboxSql)
        .to[List]((account, account, channels.keys.toList))
    ).flatMap(_.traverse { case (id, unread, last) =>
      last.traverse(decodeMessage).map(InboxEntry(id, channels(id), unread, _))
    })

  private val playerMessageCountsSql: String =
    """SELECT conversation_id, author_id, LEAST(count(*), 2147483647)::int
       FROM messages WHERE conversation_id = ANY(?::uuid[]) AND author_id IS NOT NULL
       GROUP BY conversation_id, author_id"""
  def playerMessageCounts(
    connection: Connection, ids: List[ConversationId]
  ): IO[Map[(ConversationId, AccountId), Int]] =
    if ids.isEmpty then IO.pure(Map.empty)
    else connection.run(
      Query[List[ConversationId], ((ConversationId, AccountId), Int)](playerMessageCountsSql)
        .to[List](ids.distinct)
    ).map(_.toMap)

  private val lastMessageAtSql: String =
    """SELECT c.id, latest.sent_at
       FROM unnest(?::uuid[]) AS c(id)
       CROSS JOIN LATERAL (
         SELECT sent_at FROM messages WHERE conversation_id = c.id
         ORDER BY seq DESC LIMIT 1
       ) latest"""
  def lastMessageAt(
    connection: Connection, ids: List[ConversationId]
  ): IO[Map[ConversationId, Timestamp]] =
    if ids.isEmpty then IO.pure(Map.empty)
    else connection.run(
      Query[List[ConversationId], (ConversationId, Timestamp)](lastMessageAtSql).to[List](ids.distinct)
    ).map(_.toMap)
