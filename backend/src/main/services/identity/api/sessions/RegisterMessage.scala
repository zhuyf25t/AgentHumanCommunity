package services.identity.api

import cats.effect.IO
import java.util.UUID
import services.identity.objects.*
import services.identity.tables.{AccountTable, HumanSessionTable, InviteCodeTable}
import services.identity.utils.{CredentialSecrets, PasswordHash}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{AppConfig, CommandError, ConflictReason, ForbiddenReason}

/** Account, optional invitation debit and the first session commit together. */
final case class RegisterMessage(request: RegisterRequest)(using config: AppConfig)
    extends APIMessage[Either[CommandError, SessionIssued]]:
  private val denied = CommandError.Forbidden(ForbiddenReason.Invite)

  override def plan(connection: Connection): IO[Either[CommandError, SessionIssued]] =
    val invite = if config.inviteRequired then request.invite.flatMap(InviteCode.parse(_).toOption)
                 else None
    if config.inviteRequired && invite.isEmpty then IO.pure(Left(denied))
    else
      for
        hash <- PasswordHash.create(request.password)
        id <- IO.delay(AccountId.fromGenerated(UUID.randomUUID()))
        session <- CredentialSecrets.newSession()
        admitted <- invite.fold(IO.pure(true))(code => InviteCodeTable.use(connection, code))
        result <- if admitted then insert(connection, id, hash, session, attempts = 3)
                  else IO.pure(Left(denied))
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
