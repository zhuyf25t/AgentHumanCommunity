package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import services.agent.objects.Line
import services.agent.utils.AgentBriefs
import services.chat.api.GetHistoryMessage
import services.chat.objects.{ConversationId, MessageSeq}
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.api.WorldRuntime

/** 保留原始身份查询历史，权限及清空边界由 Chat 检查，只投影账号名、来源和正文风险。 */
final case class GetAgentHistoryMessage(
  actor: Actor, conversation: ConversationId, before: Option[MessageSeq], limit: Int
)(using world: WorldRuntime) extends APIMessage[Either[CommandError, List[Line]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Line]]] =
    if actor.via != ActorKind.Agent then
      IO.pure(Left(CommandError.Forbidden(ForbiddenReason.AgentOnly)))
    else if limit < 1 || limit > Line.historyLimit then
      IO.pure(Left(CommandError.Invalid("limit", "out of range")))
    else (for
      messages <- EitherT(GetHistoryMessage(actor, conversation, before, limit).plan(connection))
      names <- EitherT.liftF(AccountTable.handles(connection, messages.flatMap(AgentBriefs.author).toSet))
      lines = messages.map(AgentBriefs.line(_, names))
      _ <- EitherT.liftF(IO.raiseUnless(lines.size <= limit && Line.strictlyIncreasing(lines.reverse))(
        new IllegalStateException("Unexpected history window")))
    yield lines).value
