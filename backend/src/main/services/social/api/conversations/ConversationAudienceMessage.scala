package services.social.api

import cats.effect.IO
import services.chat.objects.ConversationId
import services.identity.objects.AccountId
import services.social.tables.{CircleTable, FriendshipTable, GroupTable}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Compute actual readers in the same transaction as the message append. */
final case class ConversationAudienceMessage(conversation: ConversationId)
    extends APIMessage[Either[CommandError, List[AccountId]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[AccountId]]] =
    for
      pair <- FriendshipTable.audience(connection, conversation)
      circle <- CircleTable.audience(connection, conversation)
      group <- GroupTable.audience(connection, conversation)
    yield Right((pair ++ circle ++ group).distinct.sortBy(_.toString))
