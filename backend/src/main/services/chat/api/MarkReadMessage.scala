package services.chat.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.{AccessMode, ConversationId, MessageSeq}
import services.chat.tables.ConversationReadTable
import services.chat.utils.ChatAccess
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.api.CheckConversationAccessMessage
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.api.WorldRuntime

/** Advance this account only, never beyond the highest message already present. */
final case class MarkReadMessage(
  actor: Actor, conversation: ConversationId, upTo: MessageSeq
)(using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val access = CheckConversationAccessMessage(actor, conversation, AccessMode.Read)
    (for
      _ <- ChatAccess.agentGate(connection, actor)
      _ <- EitherT(access.plan(connection))
      _ <- EitherT.cond[IO](summon[Ordering[MessageSeq]].gteq(upTo, MessageSeq.zero), (),
        CommandError.Invalid("upTo", "Expected a non-negative sequence"))
      _ <- EitherT.liftF(ConversationReadTable.advance(connection, actor.account.id, conversation, upTo))
      _ <- EitherT(access.plan(connection))
    yield ()).value
