package services.identity.api

import cats.effect.IO
import services.identity.objects.Handle
import services.identity.tables.AccountBanTable
import services.identity.utils.AccountAccess
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Local command. Removing the ban never reinstates revoked credentials. */
final case class UnbanAccountByAdminMessage(handle: Handle)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    AccountAccess.withLockedHandle(connection, handle) { id =>
      AccountBanTable.unban(connection, id)
        .map(removed => Either.cond(removed, (), CommandError.NotFound("ban")))
    }
