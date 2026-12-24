package services.identity.api

import cats.effect.IO
import java.util.UUID
import services.identity.objects.*
import services.identity.tables.{AccountTable, HumanSessionTable}
import services.identity.utils.{CredentialSecrets, PasswordHash}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}

/** 账号和首个登录会话在同一事务内创建。 */
final case class RegisterMessage(request: RegisterRequest)
    extends APIMessage[Either[CommandError, SessionIssued]]:
  override def plan(connection: Connection): IO[Either[CommandError, SessionIssued]] =
    for
      hash <- PasswordHash.create(request.password)
      id <- IO.delay(AccountId.fromGenerated(UUID.randomUUID()))
      session <- CredentialSecrets.newSession()
      result <- insert(connection, id, hash, session, attempts = 3)
    yield result

  private def insert(
    connection: Connection, id: AccountId, hash: String, session: SessionToken, attempts: Int
  ): IO[Either[CommandError, SessionIssued]] =
    val account = Account(id, request.email, request.handle)
    AccountTable.insert(connection, account, hash).flatMap {
      case true =>
        HumanSessionTable.addSession(connection, id, session)
          .as(Right(SessionIssued(session, Actor(account, ActorKind.Human))))
      case false =>
        // A fresh READ COMMITTED statement can see the concurrent winner.
        AccountTable.conflictingField(connection, account.email, account.handle).flatMap {
          case Some("email") => IO.pure(Left(CommandError.Conflict(ConflictReason.Email)))
          case Some("handle") => IO.pure(Left(CommandError.Conflict(ConflictReason.Handle)))
          case None if attempts > 1 =>
            IO.delay(AccountId.fromGenerated(UUID.randomUUID()))
              .flatMap(next => insert(connection, next, hash, session, attempts - 1))
          case None => IO.raiseError(new IllegalStateException("Account ID allocation failed"))
        }
    }
