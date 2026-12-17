package services.social.api

import cats.effect.IO
import services.chat.objects.{ConversationId, ConversationKind}
import services.identity.objects.AccountId
import services.social.objects.GroupPhase
import services.social.tables.{CircleTable, FriendshipTable, GroupTable}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Expired friendships and archived memberships retain readable history. Voting does not. */
final case class ListReadableConversationsMessage(account: AccountId)
    extends APIMessage[Either[CommandError, List[(ConversationId, ConversationKind)]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[(ConversationId, ConversationKind)]]] =
    for
      direct <- FriendshipTable.readable(connection, account)
      circles <- CircleTable.readable(connection, account)
      groups <- GroupTable.forMember(connection, account)
    yield
      val groupChats = groups.flatMap { group =>
        group.phase match
          case GroupPhase.Voting(_, _) => None
          case GroupPhase.Active | GroupPhase.Dissolved =>
            Some(group.conversation -> ConversationKind.InGroup(group.id))
      }
      Right((direct.map(_ -> ConversationKind.Direct) ++ circles ++ groupChats).distinctBy(_._1))
