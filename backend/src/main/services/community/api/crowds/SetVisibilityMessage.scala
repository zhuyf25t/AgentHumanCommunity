package services.community.api

import cats.effect.IO
import services.community.objects.Visibility
import services.community.tables.MapInvisibleTable
import services.identity.objects.AccountId
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** The route supplies the human session's account. Reapplying the same preference is safe. */
final case class SetVisibilityMessage(account: AccountId, invisible: Boolean)
    extends APIMessage[Either[CommandError, Visibility]]:
  override def plan(connection: Connection): IO[Either[CommandError, Visibility]] =
    AccountTable.lock(connection, account).flatMap {
      case false => IO.pure(Left(CommandError.Unauthenticated))
      case true =>
        val write =
          if invisible then MapInvisibleTable.hide(connection, account)
          else MapInvisibleTable.show(connection, account)
        write.as(Right(Visibility(invisible)))
    }
