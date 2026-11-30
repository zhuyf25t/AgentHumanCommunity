package ahc.services.chat.api

import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.chat.tables.ChatTables
import ahc.services.identity.objects.Actor
import ahc.shared.CommandError
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.effect.{IO, Ref}
import cats.syntax.all.*
import doobie.{ConnectionIO, Transactor}
import doobie.implicits.*

import java.util.UUID
import scala.util.control.NoStackTrace

/** 会话的类别用于 conversations.kind，圈与群的会话映射由 social 保存。 */
enum ConversationCategory: // [FROZEN]
  case Direct, Circle, Group

trait ChatApi: // [FROZEN]
  def createConversation(category: ConversationCategory): IO[ConversationId]
  def postSystem(conversation: ConversationId, body: MessageBody): IO[Message]
  def send(actor: Actor, request: SendRequest): IO[Either[CommandError, Message]]
  def history(actor: Actor, conversation: ConversationId, before: Option[MessageSeq], limit: Int): IO[Either[CommandError, List[Message]]]
  def markRead(actor: Actor, request: ReadRequest): IO[Either[CommandError, Unit]]
  def verify(actor: Actor, conversation: ConversationId, from: Option[(MessageSeq, ChainHash)]): IO[Either[CommandError, ChainVerdict]]

  def inbox(actor: Actor): IO[List[InboxEntry]] // [FROZEN]
  def lastMessageAt(conversations: List[ConversationId]): IO[Map[ConversationId, Timestamp]] // [FROZEN]

object ChatApi:
  private final case class ChargeRejected(error: CommandError) extends RuntimeException with NoStackTrace

  def live(xa: Transactor[IO], access: ConversationAccess, clock: IO[Timestamp] = Timestamp.now): ChatApi = new ChatApi: // [FROZEN]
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
      append(conversation, Author.System, body, None, clock).flatMap {
        case Right(message) => IO.pure(message)
        case Left(error)    => IO.raiseError(IllegalStateException(s"系统消息写入失败：$error"))
      }

    def send(actor: Actor, request: SendRequest): IO[Either[CommandError, Message]] =
      authorized(actor, request.conversation, AccessMode.Write) {
        // append 仅在持有会话行锁、准备插入时才取时钟；同键重试直接返回已存消息。
        IO.uncancelable { _ =>
          for
            inserting <- Ref.of[IO, Boolean](false)
            timeOfInsert = access.charge(actor, request.conversation).flatMap {
              case Left(error) => IO.raiseError[Timestamp](ChargeRejected(error))
              case Right(())   => inserting.set(true) *> clock
            }
            result <- append(request.conversation, Author.Player(actor.account.id, actor.via),
              request.body, Some(request.key), timeOfInsert).recover {
              // doobie 已回滚事务；其他数据库或运行错误继续上抛。
              case ChargeRejected(error) => Left(error)
            }
            _ <- result match
              case Right(message) => inserting.get.flatMap { fresh =>
                if fresh then access.posted(request.conversation, actor.account.id, message.sentAt) else IO.unit
              }
              case Left(_) => IO.unit
          yield result
        }
      }

    def history(actor: Actor, conversation: ConversationId, before: Option[MessageSeq], limit: Int): IO[Either[CommandError, List[Message]]] =
      authorized(actor, conversation, AccessMode.Read) {
        if limit < 1 || limit > 50 then IO.pure(Left(CommandError.Invalid("limit", "每页须为 1–50 条")))
        else if before.exists(_.value < 0) then IO.pure(Left(CommandError.Invalid("before", "序号不能为负")))
        else ChatTables.history(conversation, before, limit).transact(xa).map(Right(_))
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
