package ahc.services.chat.api

import ahc.services.chat.objects.AccessMode
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.Actor
import ahc.shared.CommandError
import cats.effect.IO

/** 依赖倒置（README §5）：chat 定义"谁能读写这个会话"的接口，social 实现它，在 Main 中装配。 */
trait ConversationAccess: // [FROZEN]
  def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]]

object ConversationAccess:
  /** 025 接入 social 权限检查之前，默认拒绝对会话的读写。 */
  val denyAll: ConversationAccess = (_, _, _) => IO.pure(Left(CommandError.Forbidden("conversation"))) // [FROZEN]
