package services.community.api

import cats.effect.IO
import services.community.tables.GlobalMuteTable
import services.identity.objects.Handle
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Local administration only. Return whether a mute row was actually removed. */
final case class UnmuteGlobalByAdminMessage(handle: Handle)
    extends APIMessage[Either[CommandError, Boolean]]:
  override def plan(connection: Connection): IO[Either[CommandError, Boolean]] =
    AccountTable.idByHandle(connection, handle).flatMap {
      case None => IO.pure(false)
      case Some(id) =>
        AccountTable.lock(connection, id).flatMap {
          case false => IO.pure(false)
          case true => GlobalMuteTable.remove(connection, id)
        }
    }.map(result => Right(result))
