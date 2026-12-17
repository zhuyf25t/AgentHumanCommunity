package services.identity.api

import cats.effect.IO
import services.identity.objects.SessionToken
import services.identity.tables.HumanSessionTable
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** Idempotent per-login logout. A rollback must leave existing sockets alone. */
final case class LogoutMessage(session: Option[SessionToken])
    (using disconnect: SessionToken => IO[Unit])
    extends NoRequestMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    session match
      case None => IO.pure(Right(()))
      case Some(token) =>
        for
          _ <- HumanSessionTable.deleteSession(connection, token)
          _ <- connection.afterCommit(IO.defer(disconnect(token)))
        yield Right(())

  override def toString: String = "LogoutMessage([已隐藏])"
