package services.chat.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.{AccessMode, ClearResult, ConversationId, MessageSeq}
import services.chat.tables.{ConversationClearTable, ConversationReadTable}
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.api.CheckConversationAccessMessage
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.api.WorldRuntime

/** Hide messages for this human only. Keep the shared history and statistics intact. */
final case class ClearHistoryMessage(
  actor: Actor, conversation: ConversationId, upTo: MessageSeq
)(using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, ClearResult]]:
  override def plan(connection: Connection): IO[Either[CommandError, ClearResult]] =
    if actor.via != ActorKind.Human then IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    else
      val account = actor.account.id
      val access = CheckConversationAccessMessage(actor, conversation, AccessMode.Read)
      (for
        _ <- EitherT(access.plan(connection))
        _ <- EitherT.cond[IO](summon[Ordering[MessageSeq]].gteq(upTo, MessageSeq.zero), (),
          CommandError.Invalid("upTo", "Expected a non-negative sequence"))
        actual <- EitherT.liftF(ConversationClearTable.advance(connection, account, conversation, upTo))
        // The client may have overshot the tail. A newer arrival must stay unread.
        _ <- EitherT.liftF(ConversationReadTable.advance(connection, account, conversation, actual))
        _ <- EitherT(access.plan(connection))
      yield ClearResult(conversation, actual)).value
