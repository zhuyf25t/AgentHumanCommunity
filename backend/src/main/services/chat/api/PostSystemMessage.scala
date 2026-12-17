package services.chat.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.{Author, ConversationId, Message, MessageBody, MessageSeq}
import services.chat.tables.{ConversationTable, MessageTable}
import services.chat.utils.{ChatDelivery, RiskFlags}
import services.realtime.api.RealtimeRuntime
import services.social.api.ConversationAudienceMessage
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, Timestamp}

/** Internal only. The caller owns the relationship change and supplies its event time.
  * The final members receive the notice, without an MP charge or a player send key.
  */
final case class PostSystemMessage(
  conversation: ConversationId, body: MessageBody, at: Timestamp
)(using locks: KeyedLocks[ConversationId], tx: Transactions, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Message]]:
  override def plan(connection: Connection): IO[Either[CommandError, Message]] =
    (for
      locked <- EitherT.liftF[IO, CommandError, Boolean](ConversationTable.lock(connection, conversation))
      _ <- EitherT.cond[IO](locked, (), CommandError.NotFound("conversation"))
      tail <- EitherT.liftF(MessageTable.tail(connection, conversation))
      seq <- EitherT.liftF(IO.fromEither(MessageSeq.next(tail).left.map(new IllegalStateException(_))))
      posted = Message(conversation, seq, Author.System, body, RiskFlags.detect(body), at)
      inserted <- EitherT.liftF(MessageTable.insert(connection, posted, None))
      _ <- EitherT.liftF(IO.raiseUnless(inserted)(new IllegalStateException("System message not written")))
      audience <- EitherT(ConversationAudienceMessage(conversation).plan(connection))
      _ <- EitherT.liftF(ChatDelivery.stage(connection, posted, audience))
    yield posted).value
