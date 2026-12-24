package services.identity.api

import cats.effect.IO
import services.identity.objects.Handle
import services.identity.tables.{AccountBanTable, AgentLinkTable, HumanSessionTable, PairingCodeTable}
import services.identity.utils.AccountAccess
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, JsonConventions}

/** Local ban removes all existing logins, the Agent binding and any pending code. */
final case class BanAccountByAdminMessage(handle: Handle, days: Int, reason: String)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    if days < 1 || days > 3650 then IO.pure(Left(CommandError.Invalid("days", "Expected 1 to 3650")))
    else if !JsonConventions.validText(reason) then
      IO.pure(Left(CommandError.Invalid("reason", "Invalid text")))
    else
      val kept = reason.substring(0, reason.offsetByCodePoints(0, reason.codePointCount(0, reason.length).min(200)))
      AccountAccess.withLockedHandle(connection, handle) { id =>
        for
          _ <- AccountBanTable.ban(connection, id, days, kept)
          _ <- HumanSessionTable.deleteFor(connection, id)
          _ <- AgentLinkTable.revokeAgent(connection, id)
          _ <- PairingCodeTable.deleteFor(connection, id)
        yield Right(())
      }

  override def toString: String = "BanAccountByAdminMessage([已隐藏])"
