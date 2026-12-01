package ahc.services.chat.api

import ahc.services.chat.objects.{AccessMode, ConversationKind}
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.IO

/** 依赖倒置（README §5）：chat 定义"谁能读写这个会话"的接口，social 实现它，在 Main 中装配。 */
trait ConversationAccess: // [FROZEN]
  def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]]
  /** 即将插入一条新的玩家消息时调用一次；Left 则不写消息。 */
  def charge(actor: Actor, conversation: ConversationId): IO[Either[CommandError, Unit]]
  /** 事务内扣费，成功后返回一个在事务结束后执行的通知。 */
  private[ahc] def chargeWithNotification(actor: Actor, conversation: ConversationId): IO[Either[CommandError, IO[Unit]]] =
    charge(actor, conversation).map(_.map(_ => IO.unit))
  /** 一条玩家消息成功追加后调用（系统消息不调用）。 */
  def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit]
  /** actor 可读的全部会话及其频道。 */
  def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]]
  /** 能读该会话的账号（升序、去重）；未知会话 → Nil。 */
  def audience(conversation: ConversationId): IO[List[AccountId]]

object ConversationAccess:
  val denyAll: ConversationAccess = new ConversationAccess: // [FROZEN]
    def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
      IO.pure(Left(CommandError.Forbidden("conversation")))
    def charge(actor: Actor, conversation: ConversationId): IO[Either[CommandError, Unit]] =
      IO.pure(Left(CommandError.Forbidden("conversation")))
    def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit] = IO.unit
    def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] = IO.pure(Nil)
    def audience(conversation: ConversationId): IO[List[AccountId]] = IO.pure(Nil)
