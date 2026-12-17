package services.identity.api

import cats.effect.IO
import services.identity.objects.Handle
import services.identity.tables.AgentLinkTable
import services.identity.utils.AccountAccess
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Local command reports whether a binding existed. */
final case class RevokeAgentByHandleMessage(handle: Handle)
    extends APIMessage[Either[CommandError, Boolean]]:
  override def plan(connection: Connection): IO[Either[CommandError, Boolean]] =
    AccountAccess.withLockedHandle(connection, handle) { id =>
      AgentLinkTable.revokeAgent(connection, id).map(Right(_))
    }
