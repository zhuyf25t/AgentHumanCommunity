package services.identity.api

import cats.effect.IO
import services.identity.objects.{Actor, ActorKind, LoginRequest, SessionIssued}
import services.identity.tables.{AccountBanTable, AccountTable, HumanSessionTable}
import services.identity.utils.{CredentialSecrets, PasswordHash}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason}

/** Verify even for an unknown email. A successful login keeps other sessions alive. */
final case class LoginMessage(request: LoginRequest)
    extends APIMessage[Either[CommandError, SessionIssued]]:
  override def plan(connection: Connection): IO[Either[CommandError, SessionIssued]] =
    for
      record <- AccountTable.loginAccount(connection, request.email)
      valid <- PasswordHash.verify(request.password, record.map(_._2))
      result <- record match
        case Some((account, _)) if valid =>
          AccountTable.lock(connection, account.id).flatMap {
            case false => IO.pure(Left(CommandError.Unauthenticated))
            case true =>
              AccountBanTable.isBanned(connection, account.id).flatMap {
                case true => IO.pure(Left(CommandError.Forbidden(ForbiddenReason.Banned)))
                case false =>
                  for
                    token <- CredentialSecrets.newSession()
                    _ <- HumanSessionTable.addSession(connection, account.id, token)
                  yield Right(SessionIssued(token, Actor(account, ActorKind.Human)))
              }
          }
        case _ => IO.pure(Left(CommandError.Unauthenticated))
    yield result
