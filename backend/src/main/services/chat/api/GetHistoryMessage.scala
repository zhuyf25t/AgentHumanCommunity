package services.chat.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.{AccessMode, ConversationId, Message, MessageSeq}
import services.chat.tables.MessageTable
import services.identity.objects.{Actor, ActorKind}
import services.social.api.CheckConversationAccessMessage
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.api.WorldRuntime

/** Fetch a descending page below an exclusive cursor, without advancing the read position. */
final case class GetHistoryMessage(
  actor: Actor, conversation: ConversationId, before: Option[MessageSeq], limit: Int
)(using world: WorldRuntime) extends APIMessage[Either[CommandError, List[Message]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Message]]] =
    val access = CheckConversationAccessMessage(actor, conversation, AccessMode.Read)
    val maximum = actor.via match
      case ActorKind.Human => Message.historyLimit
      case ActorKind.Agent => 20
    (for
      _ <- EitherT(access.plan(connection))
      _ <- EitherT.cond[IO](limit >= 1 && limit <= maximum, (),
        CommandError.Invalid("limit", s"Expected 1 to $maximum"))
      _ <- EitherT.cond[IO](before.forall(s => summon[Ordering[MessageSeq]].gteq(s, MessageSeq.zero)),
        (), CommandError.Invalid("before", "Expected a non-negative cursor"))
      page <- EitherT.liftF(MessageTable.history(connection, actor.account.id, conversation, before, limit))
      _ <- EitherT.liftF(IO.raiseWhen(page.sizeIs > limit)(new IllegalStateException("Oversized history page")))
      _ <- EitherT(access.plan(connection))
    yield page).value
