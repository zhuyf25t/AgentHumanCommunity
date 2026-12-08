package ahc.services.chat.api

import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.chat.tables.ChatTables
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.identity.objects.Actor
import ahc.shared.{CommandError, KeyedLocks}
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.effect.{Deferred, IO, Ref}
import cats.syntax.all.*
import doobie.{ConnectionIO, Transactor}
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.util.UUID
import scala.util.control.NoStackTrace

/** 会话的类别用于 conversations.kind，圈与群的会话映射由 social 保存。 */
enum ConversationCategory: // [FROZEN]
  case Direct, Circle, Group

trait ChatApi: // [FROZEN]
  def createConversation(category: ConversationCategory): IO[ConversationId]
  def postSystem(conversation: ConversationId, body: MessageBody): IO[Message]
  private[ahc] def publishPosted(message: Message): IO[Unit]
  def send(actor: Actor, request: SendRequest): IO[Either[CommandError, Message]]
  def history(actor: Actor, conversation: ConversationId, before: Option[MessageSeq], limit: Int): IO[Either[CommandError, List[Message]]]
  def markRead(actor: Actor, request: ReadRequest): IO[Either[CommandError, Unit]]
  def verify(actor: Actor, conversation: ConversationId, from: Option[(MessageSeq, ChainHash)]): IO[Either[CommandError, ChainVerdict]]
  /** 只对本人清空到 upTo（主人反馈 2026-12-08）；消息链本身不变。 */
  def clear(actor: Actor, request: ClearRequest): IO[Either[CommandError, ClearResult]]

  def inbox(actor: Actor): IO[List[InboxEntry]] // [FROZEN]
  def lastMessageAt(conversations: List[ConversationId]): IO[Map[ConversationId, Timestamp]] // [FROZEN]

object ChatApi:
  // Group membership and its announcements commit together, including the message sequence and hash.
  private[ahc] def createGroupConversation(id: ConversationId, now: Timestamp): ConnectionIO[Unit] =
    ChatTables.create(id, ConversationCategory.Group, now)

  private[ahc] def groupAnnouncement(id: ConversationId, text: String, now: Timestamp): ConnectionIO[Message] =
    for
      body <- MessageBody.parse(text).leftMap(reason => IllegalArgumentException(reason)).liftTo[ConnectionIO]
      result <- ChatTables.append(id, Author.System, body, None, now.pure[ConnectionIO])
      message <- result.leftMap(error => IllegalStateException(s"群系统消息写入失败：$error")).liftTo[ConnectionIO]
    yield message

  /** 一次读取这些私聊里各玩家的发言数；系统消息没有 author_id。 */
  private[ahc] def playerMessageCounts(conversations: List[ConversationId]): ConnectionIO[Map[(ConversationId, AccountId), Int]] =
    if conversations.isEmpty then Map.empty[(ConversationId, AccountId), Int].pure[ConnectionIO]
    else
      val ids = conversations.map(_.value).toArray
      sql"""SELECT conversation_id, author_id, count(*)::integer FROM messages
            WHERE conversation_id = ANY($ids) AND author_id IS NOT NULL
            GROUP BY conversation_id, author_id""".query[(UUID, UUID, Int)].to[List]
        .map(_.iterator.map((c, author, n) => (ConversationId(c), AccountId(author)) -> n).toMap)

  private final case class ChargeRejected(error: CommandError) extends RuntimeException with NoStackTrace

  def live(xa: Transactor[IO], access: ConversationAccess, clock: IO[Timestamp] = Timestamp.now,
           events: ChatEvents = ChatEvents.noop): ChatApi = new ChatApi: // [FROZEN]
    private val appendLocks = Deferred.unsafe[IO, KeyedLocks[ConversationId]]

    // 数据库行锁确定 seq；会话锁把提交后发布也纳入同一顺序。
    private def orderedAppend[A](conversation: ConversationId)(action: IO[A]): IO[A] =
      if events eq ChatEvents.noop then action
      else
        val locks = appendLocks.tryGet.flatMap {
          case Some(ready) => IO.pure(ready)
          case None => KeyedLocks.create[ConversationId].flatMap(fresh => appendLocks.complete(fresh) *> appendLocks.get)
        }
        locks.flatMap(_.withKey(conversation)(IO.uncancelable(_ => action)))

    private def logPublishFailure(error: Throwable): IO[Unit] =
      IO.println(s"聊天事件发布失败（${error.getClass.getSimpleName}）").attempt.void

    private[ahc] def publishPosted(message: Message): IO[Unit] =
      if events eq ChatEvents.noop then IO.unit
      else IO.defer(access.audience(message.conversation)).flatMap(events.posted(message, _)).handleErrorWith(logPublishFailure)

    def createConversation(category: ConversationCategory): IO[ConversationId] =
      for
        id  <- IO(ConversationId(UUID.randomUUID()))
        now <- clock
        _   <- ChatTables.create(id, category, now).transact(xa)
      yield id

    private def authorized[A](actor: Actor, conversation: ConversationId, mode: AccessMode)(
        action: => IO[Either[CommandError, A]]
    ): IO[Either[CommandError, A]] =
      ChatTables.exists(conversation).transact(xa).flatMap {
        case false => IO.pure(Left(CommandError.NotFound("conversation")))
        case true =>
          access.check(actor, conversation, mode).flatMap {
            case Left(error) => IO.pure(Left(error))
            case Right(())   => action
          }
      }

    private def append(conversation: ConversationId, author: Author, body: MessageBody, key: Option[IdempotencyKey],
                       timeOfInsert: IO[Timestamp]): IO[Either[CommandError, Message]] =
      // 同一发送者和幂等键可能跨会话争用。先串行化这一键，再在会话行锁内查重、扣费、写入。
      val lockKey = (author, key) match
        case (Author.Player(id, _), Some(k)) =>
          val name = s"chat/send/${id.value}/${k.value}"
          sql"SELECT 1 FROM pg_advisory_xact_lock(hashtextextended($name, 0))".query[Int].unique.void
        case _ => ().pure[ConnectionIO]
      xa.liftF(lift => lockKey *> ChatTables.append(conversation, author, body, key, lift(timeOfInsert)))

    def postSystem(conversation: ConversationId, body: MessageBody): IO[Message] =
      orderedAppend(conversation) {
        append(conversation, Author.System, body, None, clock).flatMap {
          case Right(message) => publishPosted(message).as(message)
          case Left(error)    => IO.raiseError(IllegalStateException(s"系统消息写入失败：$error"))
        }
      }

    def send(actor: Actor, request: SendRequest): IO[Either[CommandError, Message]] =
      authorized(actor, request.conversation, AccessMode.Write) {
        // append 仅在持有会话行锁、准备插入时才取时钟；同键重试直接返回已存消息。
        orderedAppend(request.conversation) {
          IO.uncancelable { _ =>
            for
              chargeNotification <- Ref.of[IO, Option[IO[Unit]]](None)
              timeOfInsert = access.chargeWithNotification(actor, request.conversation).flatMap {
                case Left(error) => IO.raiseError[Timestamp](ChargeRejected(error))
                case Right(notifyCharge) => chargeNotification.set(Some(notifyCharge)) *> clock
              }
              // 即使消息事务回滚，已经扣除的 MP 也要在事务结束后通知。
              notifyCharge = chargeNotification.get.flatMap(_.traverse_(_.handleErrorWith(logPublishFailure)))
              result <- append(request.conversation, Author.Player(actor.account.id, actor.via),
                request.body, Some(request.key), timeOfInsert)
                .guarantee(notifyCharge)
                .recover {
                  // doobie 已回滚事务；其他数据库或运行错误继续上抛。
                  case ChargeRejected(error) => Left(error)
                }
              _ <- result match
                case Right(message) => chargeNotification.get.flatMap(_.traverse_ { _ =>
                  IO.defer(access.posted(request.conversation, actor.account.id, message.sentAt))
                    .guarantee(publishPosted(message))
                })
                case Left(_) => IO.unit
            yield result
          }
        }
      }

    def history(actor: Actor, conversation: ConversationId, before: Option[MessageSeq], limit: Int): IO[Either[CommandError, List[Message]]] =
      authorized(actor, conversation, AccessMode.Read) {
        if limit < 1 || limit > 50 then IO.pure(Left(CommandError.Invalid("limit", "每页须为 1–50 条")))
        else if before.exists(_.value < 0) then IO.pure(Left(CommandError.Invalid("before", "序号不能为负")))
        else ChatTables.history(actor.account.id, conversation, before, limit).transact(xa).map(Right(_))
      }

    def clear(actor: Actor, request: ClearRequest): IO[Either[CommandError, ClearResult]] =
      authorized(actor, request.conversation, AccessMode.Read) {
        if request.upTo.value < 0 then IO.pure(Left(CommandError.Invalid("upTo", "序号不能为负")))
        else
          (ChatTables.clear(actor.account.id, request.conversation, request.upTo) <*
            ChatTables.markRead(actor.account.id, request.conversation, request.upTo))
            .transact(xa).map(seq => Right(ClearResult(request.conversation, seq)))
      }

    def markRead(actor: Actor, request: ReadRequest): IO[Either[CommandError, Unit]] =
      authorized(actor, request.conversation, AccessMode.Read) {
        if request.upTo.value < 0 then IO.pure(Left(CommandError.Invalid("upTo", "序号不能为负")))
        else ChatTables.markRead(actor.account.id, request.conversation, request.upTo).transact(xa).as(Right(()))
      }

    def verify(actor: Actor, conversation: ConversationId, from: Option[(MessageSeq, ChainHash)]): IO[Either[CommandError, ChainVerdict]] =
      authorized(actor, conversation, AccessMode.Read) {
        val start = from.getOrElse((MessageSeq.genesis, ChainHash.genesis))
        if start._1.value < 0 then IO.pure(Left(CommandError.Invalid("fromSeq", "序号不能为负")))
        else ChatTables.verify(conversation, start).transact(xa)
      }

    def inbox(actor: Actor): IO[List[InboxEntry]] =
      access.readable(actor).flatMap(channels => ChatTables.inbox(actor.account.id, channels).transact(xa))

    def lastMessageAt(conversations: List[ConversationId]): IO[Map[ConversationId, Timestamp]] =
      ChatTables.lastMessageAt(conversations).transact(xa)
