package ahc.services.chat.tables

import ahc.services.chat.api.ConversationCategory
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.CommandError
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.time.{OffsetDateTime, ZoneOffset}
import java.util.{Locale, UUID}

private[chat] object ChatTables:
  private case class Stored(conversation: UUID, seq: Long, authorId: Option[UUID], kind: String,
                            body: String, flags: Array[String], sentAt: OffsetDateTime, hash: String):
    def decode: Either[String, Message] =
      for
        author <- (authorId, kind) match
          case (None, "system")     => Right(Author.System)
          case (Some(id), "human") => Right(Author.Player(AccountId(id), ActorKind.Human))
          case (Some(id), "agent") => Right(Author.Player(AccountId(id), ActorKind.Agent))
          case _                   => Left("无效的消息作者")
        text <- MessageBody.parse(body)
        // 输入在写入前已规范化。读取时若再次规范化会掩盖对已存正文的更改。
        _ <- Either.cond(text.value == body, (), "存储的消息正文已变化")
        risks <- flags.toList.traverse(name => RiskFlag.values.find(_.toString == name).toRight("无效的风险标记"))
        digest <- ChainHash.parse(hash)
      yield Message(ConversationId(conversation), MessageSeq(seq), author, text, risks,
        Timestamp.fromInstant(sentAt.toInstant), digest)

    def message: Message = decode.fold(reason => throw IllegalStateException(reason), identity)

  private val messages =
    fr"""SELECT conversation_id, seq, author_id, author_kind, body, flags, sent_at, encode(hash, 'hex')
         FROM messages"""

  def create(id: ConversationId, category: ConversationCategory, at: Timestamp): ConnectionIO[Unit] =
    val kind = category.toString.toLowerCase(Locale.ROOT)
    val timestamp = at.instant.atOffset(ZoneOffset.UTC)
    sql"INSERT INTO conversations (id, kind, created_at) VALUES (${id.value}, $kind, $timestamp)".update.run.void

  def exists(c: ConversationId): ConnectionIO[Boolean] =
    sql"SELECT EXISTS (SELECT 1 FROM conversations WHERE id = ${c.value})".query[Boolean].unique

  private def tail(c: ConversationId): ConnectionIO[(MessageSeq, ChainHash)] =
    sql"""SELECT seq, encode(hash, 'hex') FROM messages WHERE conversation_id = ${c.value}
          ORDER BY seq DESC LIMIT 1""".query[(Long, String)].option.map {
      case None => (MessageSeq.genesis, ChainHash.genesis)
      case Some((seq, hex)) =>
        (MessageSeq(seq), ChainHash.parse(hex).fold(reason => throw IllegalStateException(reason), identity))
    }

  def append(c: ConversationId, author: Author, body: MessageBody, key: Option[IdempotencyKey],
             now: ConnectionIO[Timestamp]): ConnectionIO[Either[CommandError, Message]] =
    val (authorId, kind) = author match
      case Author.System          => (None, "system")
      case Author.Player(id, via) => (Some(id.value), via.toString.toLowerCase(Locale.ROOT))
    val keyId = key.map(_.value)
    def existing: ConnectionIO[Option[Stored]] = (authorId, keyId) match
      case (Some(id), Some(k)) =>
        (messages ++ fr"WHERE author_id = $id AND idempotency_key = $k").query[Stored].option
      case _ => Option.empty[Stored].pure[ConnectionIO]

    def replay(row: Stored): Either[CommandError, Message] =
      if row.conversation == c.value && row.body == body.value then Right(row.message)
      else Left(CommandError.Conflict("idempotencyKey"))

    def insert: ConnectionIO[Either[CommandError, Message]] =
      for
        previous <- tail(c)
        at <- now
        draft = Message(c, previous._1.next, author, body, RiskFlags.detect(body), at, ChainHash.genesis)
        message = draft.copy(hash = MessageChain.link(previous._2, draft))
        flags = message.flags.map(_.toString).toArray
        sentAt = at.instant.atOffset(ZoneOffset.UTC)
        count <- sql"""INSERT INTO messages (conversation_id, seq, author_id, author_kind, body, flags, sent_at, hash, idempotency_key)
                       VALUES (${c.value}, ${message.seq.value}, $authorId, $kind, ${body.value}, $flags, $sentAt,
                               decode(${message.hash.value}, 'hex'), $keyId)
                       ON CONFLICT (author_id, idempotency_key) DO NOTHING""".update.run
        result <- if count == 1 then (Right(message): Either[CommandError, Message]).pure[ConnectionIO]
                  // 另一个会话可能在本会话持锁期间先提交了同一键。下一条 READ COMMITTED 查询可见胜者。
                  else existing.map(_.map(replay).getOrElse(throw IllegalStateException("幂等消息缺失")))
      yield result

    sql"SELECT id FROM conversations WHERE id = ${c.value} FOR UPDATE".query[UUID].option.flatMap {
      case None    => (Left(CommandError.NotFound("conversation")): Either[CommandError, Message]).pure[ConnectionIO]
      case Some(_) => existing.flatMap {
        case Some(row) => replay(row).pure[ConnectionIO]
        case None      => insert
      }
    }

  /** 本人清空过的位置：序号 ≤ 它的消息对本人不再出现（其他成员不受影响）。 */
  private def clearedBy(account: AccountId, c: Fragment): Fragment =
    fr"""COALESCE((SELECT cleared_seq FROM conversation_clears
                   WHERE account_id = ${account.value} AND conversation_id = """ ++ c ++ fr"), 0)"

  def history(account: AccountId, c: ConversationId, before: Option[MessageSeq], limit: Int): ConnectionIO[List[Message]] =
    val cursor = before.fold(Fragment.empty)(seq => fr"AND seq < ${seq.value}")
    (messages ++ fr"WHERE conversation_id = ${c.value} AND seq >" ++ clearedBy(account, fr"${c.value}") ++ cursor ++
      fr"ORDER BY seq DESC LIMIT $limit").query[Stored].to[List].map(_.map(_.message))

  /** 清空到 upTo（不超过当前最新序号）；只前进不后退。返回实际清空到的序号。 */
  def clear(account: AccountId, c: ConversationId, upTo: MessageSeq): ConnectionIO[MessageSeq] =
    sql"""INSERT INTO conversation_clears (account_id, conversation_id, cleared_seq)
          SELECT ${account.value}, ${c.value}, LEAST(${upTo.value}, COALESCE(MAX(seq), 0)) FROM messages
          WHERE conversation_id = ${c.value}
          ON CONFLICT (account_id, conversation_id) DO UPDATE
          SET cleared_seq = GREATEST(conversation_clears.cleared_seq, EXCLUDED.cleared_seq)
          RETURNING cleared_seq""".query[Long].unique.map(MessageSeq(_))

  def markRead(id: AccountId, c: ConversationId, upTo: MessageSeq): ConnectionIO[Unit] =
    sql"""INSERT INTO conversation_reads (account_id, conversation_id, last_read_seq)
          SELECT ${id.value}, ${c.value}, LEAST(${upTo.value}, COALESCE(MAX(seq), 0)) FROM messages
          WHERE conversation_id = ${c.value}
          ON CONFLICT (account_id, conversation_id) DO UPDATE
          SET last_read_seq = GREATEST(conversation_reads.last_read_seq, EXCLUDED.last_read_seq)""".update.run.void

  def verify(c: ConversationId, start: (MessageSeq, ChainHash)): ConnectionIO[Either[CommandError, ChainVerdict]] =
    sql"SELECT COALESCE(MAX(seq), 0) FROM messages WHERE conversation_id = ${c.value}".query[Long].unique.flatMap { end =>
      if start._1.value > end then
        (Left(CommandError.Invalid("fromSeq", "起始序号超过当前最大序号")): Either[CommandError, ChainVerdict]).pure[ConnectionIO]
      else
        // 上界固定在校验开始时的最后一条消息；之后正常追加的消息属于下一次校验。
        val rows = messages ++ fr"WHERE conversation_id = ${c.value} AND seq > ${start._1.value} AND seq <= $end ORDER BY seq"
        rows.query[Stored].stream.scan[ChainVerdict](ChainVerdict.Intact(start._1, start._2)) {
          case (ChainVerdict.Intact(seq, hash), row) =>
            row.decode.fold(_ => ChainVerdict.Broken(MessageSeq(row.seq)), msg => MessageChain.verify((seq, hash), List(msg)))
          case (broken, _) => broken
        }.takeThrough {
          case ChainVerdict.Intact(_, _) => true
          case _                         => false
        }.compile.lastOrError.map(Right(_))
    }

  def inbox(account: AccountId, readable: List[(ConversationId, ConversationKind)]): ConnectionIO[List[InboxEntry]] =
    if readable.isEmpty then List.empty[InboxEntry].pure[ConnectionIO]
    else
      val channels = readable.toMap
      val ids = channels.keysIterator.map(_.value).toArray
      // 清空过的会话：清空点之后没有新消息就不出现在列表里（好友、圈、群仍在通讯录；已消散的圈就此消失）。
      val rows = fr"""SELECT c.id, LEAST(2147483647, GREATEST(0, COALESCE(last.seq, 0)
                               - GREATEST(COALESCE(r.last_read_seq, 0), COALESCE(k.cleared_seq, 0))))::int,
                             last.*
                      FROM conversations c
                      LEFT JOIN conversation_reads r ON r.conversation_id = c.id AND r.account_id = ${account.value}
                      LEFT JOIN conversation_clears k ON k.conversation_id = c.id AND k.account_id = ${account.value}
                      LEFT JOIN LATERAL (""" ++ messages ++ fr"""
                        WHERE conversation_id = c.id ORDER BY seq DESC LIMIT 1
                      ) last ON true
                      WHERE c.id = ANY($ids) AND (k.cleared_seq IS NULL OR last.seq > k.cleared_seq)
                      ORDER BY last.sent_at DESC NULLS LAST, c.id"""
      rows.query[(UUID, Int, Option[Stored])].to[List].map(_.map { (id, unread, last) =>
        val c = ConversationId(id)
        InboxEntry(c, channels(c), unread, last.map(_.message))
      })

  def lastMessageAt(conversations: List[ConversationId]): ConnectionIO[Map[ConversationId, Timestamp]] =
    if conversations.isEmpty then Map.empty[ConversationId, Timestamp].pure[ConnectionIO]
    else
      val ids = conversations.map(_.value).toArray
      sql"""SELECT requested.id, last.sent_at FROM unnest($ids::uuid[]) AS requested(id)
            CROSS JOIN LATERAL (
              SELECT sent_at FROM messages WHERE conversation_id = requested.id ORDER BY seq DESC LIMIT 1
            ) last""".query[(UUID, OffsetDateTime)].to[List].map(_.iterator.map { (id, at) =>
        ConversationId(id) -> Timestamp.fromInstant(at.toInstant)
      }.toMap)
