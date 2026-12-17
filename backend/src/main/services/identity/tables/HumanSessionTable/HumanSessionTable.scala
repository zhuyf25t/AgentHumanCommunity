package services.identity.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import services.identity.objects.{Account, AccountId, Email, Handle, SessionToken}
import services.identity.utils.{CredentialCollision, CredentialSecrets}
import services.system.api.Connection
import services.system.objects.Timestamp

object HumanSessionTable:
  private val addSessionSql: String =
    """INSERT INTO human_sessions (account_id, token_hash, expires_at)
       VALUES (?, ?, statement_timestamp() + interval '720 hours')"""
  def addSession(connection: Connection, id: AccountId, token: SessionToken): IO[Unit] =
    val hash = CredentialSecrets.sessionHash(token)
    CredentialCollision.retry(connection.run(
      Update[(AccountId, Array[Byte])](addSessionSql).run((id, hash))
    )).flatMap { count =>
      IO.raiseUnless(count == 1)(new IllegalStateException("Session was not created"))
    }

  private val sessionAccountSql: String =
    """SELECT a.id, a.email::text, a.handle
       FROM human_sessions s JOIN accounts a ON a.id = s.account_id
       WHERE s.token_hash = ? AND s.expires_at > statement_timestamp()"""
  def sessionAccount(connection: Connection, token: SessionToken): IO[Option[Account]] =
    connection.run(Query[Array[Byte], (AccountId, String, Handle)](sessionAccountSql)
      .toQuery0(CredentialSecrets.sessionHash(token)).option)
      .flatMap(_.traverse(row => IO.fromEither(readAccount(row).leftMap(new IllegalStateException(_)))))

  private val deleteSessionSql: String = "DELETE FROM human_sessions WHERE token_hash = ?"
  def deleteSession(connection: Connection, token: SessionToken): IO[Unit] =
    connection.run(Update[Array[Byte]](deleteSessionSql)
      .run(CredentialSecrets.sessionHash(token))).void

  private val deleteForSql: String = "DELETE FROM human_sessions WHERE account_id = ?"
  def deleteFor(connection: Connection, id: AccountId): IO[Int] =
    connection.run(Update[AccountId](deleteForSql).run(id))

  private val pruneExpiredSql: String =
    "DELETE FROM human_sessions WHERE expires_at <= statement_timestamp()"
  def pruneExpired(connection: Connection): IO[Int] =
    connection.run(Update[Unit](pruneExpiredSql).run(()))

  private val socketExpirySql: String =
    """SELECT expires_at FROM human_sessions
       WHERE token_hash = ? AND account_id = ?
         AND expires_at > statement_timestamp()"""

  private def queryExpiry(
    connection: Connection, account: AccountId, saved: Array[Byte]
  ): IO[Option[Timestamp]] =
    connection.run(Query[(Array[Byte], AccountId), Timestamp](socketExpirySql)
      .toQuery0((saved, account)).option)

  def socketExpiry(
    account: AccountId, token: SessionToken
  ): IO[Connection => IO[Option[Timestamp]]] =
    IO.delay(CredentialSecrets.sessionHash(token).clone()).map { saved =>
      (c: Connection) => queryExpiry(c, account, saved)
    }

  private def readAccount(row: (AccountId, String, Handle)): Either[String, Account] =
    val (id, raw, handle) = row
    Email.parse(raw).map(email => Account(id, email, handle))
