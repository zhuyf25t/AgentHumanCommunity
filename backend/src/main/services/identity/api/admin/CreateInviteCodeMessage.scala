package services.identity.api

import cats.effect.IO
import services.identity.objects.InviteCode
import services.identity.tables.InviteCodeTable
import services.identity.utils.CredentialSecrets
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, JsonConventions}

/** Local-only creation. Never overwrite another invitation on collision. */
final case class CreateInviteCodeMessage(uses: Int, days: Int, note: String)
    extends APIMessage[Either[CommandError, InviteCode]]:
  override def plan(connection: Connection): IO[Either[CommandError, InviteCode]] =
    if uses < 1 || uses > 10000 then IO.pure(Left(CommandError.Invalid("uses", "Expected 1 to 10000")))
    else if days <= 0 then IO.pure(Left(CommandError.Invalid("days", "Expected positive days")))
    else if !JsonConventions.validText(note) then IO.pure(Left(CommandError.Invalid("note", "Invalid text")))
    else
      val kept = note.substring(0, note.offsetByCodePoints(0, note.codePointCount(0, note.length).min(60)))
      create(connection, kept, attempts = 3).map(Right(_))

  private def create(connection: Connection, kept: String, attempts: Int): IO[InviteCode] =
    CredentialSecrets.newInviteCode().flatMap { code =>
      InviteCodeTable.create(connection, code, uses, days, kept).flatMap {
        case true => IO.pure(code)
        case false if attempts > 1 => create(connection, kept, attempts - 1)
        case false => IO.raiseError(new IllegalStateException("Repeated invite code collision"))
      }
    }

  override def toString: String = "CreateInviteCodeMessage([已隐藏])"
