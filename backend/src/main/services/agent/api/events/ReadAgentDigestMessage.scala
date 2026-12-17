package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import services.agent.objects.*
import services.agent.utils.AgentBuffer
import services.chat.objects.{ConversationId, MessageSeq}
import services.chat.tables.ConversationClearTable
import services.identity.objects.Actor
import services.social.api.ListReadableConversationsMessage
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.CommandError
import services.world.api.WorldRuntime

/** 用同笔短事务校验候选窗口、个人清空边界和最新可读交集，游标保持原切点。 */
private[agent] final case class ReadAgentDigestMessage(
  actor: Actor, epoch: EventEpoch, cursor: Long,
  gap: Boolean, events: List[EventEnvelope]
)(using world: WorldRuntime, art: ArtRuntime)
    extends APIMessage[Either[CommandError, AgentDigest]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentDigest]] =
    val account = actor.account.id
    def validated(value: AgentDigest) =
      EitherT.liftF[IO, CommandError, AgentDigest](
        IO.fromEither(AgentDigest.checked(value).left.map(
          reason => new IllegalStateException(reason))))
    def readable = EitherT(
      ListReadableConversationsMessage(account).plan(connection)
    ).map(_.iterator.map(_._1).toSet)
    (for
      view <- EitherT(LookMessage(actor).plan(connection))
      snapshot <- validated(AgentDigest(epoch, cursor, gap, events, view))
      ids = AgentBuffer.rooms(snapshot.events) ++ snapshot.view.chats.map(_.conversation)
      before <- if ids.isEmpty then
        EitherT.rightT[IO, CommandError](Set.empty[ConversationId])
        else readable.map(_ intersect ids)
      cleared <- EitherT.liftF[IO, CommandError, Map[ConversationId, MessageSeq]](
        ConversationClearTable.clearedFor(connection, account, before.toList))
      allowed <- if before.isEmpty then
        EitherT.rightT[IO, CommandError](before)
        else readable.map(_ intersect before)
      result <- validated(AgentBuffer.visible(snapshot, allowed, cleared))
    yield result).value
