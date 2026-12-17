package services.chat.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.InboxEntry
import services.chat.tables.MessageTable
import services.identity.objects.AccountId
import services.social.api.ListReadableConversationsMessage
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** Preview only channels that still belong to this account after the batch read. */
final case class GetInboxMessage(account: AccountId)
    extends NoRequestMessage[Either[CommandError, List[InboxEntry]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[InboxEntry]]] =
    def readable = EitherT(ListReadableConversationsMessage(account).plan(connection))
    readable.flatMap { first =>
      if first.isEmpty then EitherT.rightT[IO, CommandError](List.empty[InboxEntry])
      else for
        entries <- EitherT.liftF[IO, CommandError, List[InboxEntry]](
          MessageTable.inbox(connection, account, first.distinctBy(_._1)))
        current <- readable.map(_.toSet)
      yield entries.filter(entry => current.contains((entry.conversation, entry.channel)))
    }.value
