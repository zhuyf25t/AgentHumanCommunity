package services.identity.utils

import cats.effect.IO
import services.identity.objects.{AccountId, Handle}
import services.identity.tables.{AccountBanTable, AccountTable}
import services.system.api.Connection
import services.system.objects.CommandError

private[identity] object AccountAccess:
  /** Recheck the ban after acquiring the same row lock used by the admin command. */
  private[identity] def lockActive(connection: Connection, id: AccountId): IO[Boolean] =
    AccountTable.lock(connection, id).flatMap {
      case false => IO.pure(false)
      case true => AccountBanTable.isBanned(connection, id).map(banned => !banned)
    }

  /** Local operations can target a banned account, e.g. to lift its ban. */
  private[identity] def withLockedHandle[A](connection: Connection, handle: Handle)(
    action: AccountId => IO[Either[CommandError, A]]
  ): IO[Either[CommandError, A]] =
    val missing = IO.pure(Left(CommandError.NotFound("account")))
    AccountTable.idByHandle(connection, handle).flatMap {
      case None => missing
      case Some(id) =>
        AccountTable.lock(connection, id).flatMap {
          case false => missing
          case true => action(id)
        }
    }
