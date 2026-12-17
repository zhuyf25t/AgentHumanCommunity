package services.identity.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import services.identity.objects.{AccountId, PairingCode}
import services.identity.utils.{CredentialCollision, CredentialSecrets}
import services.system.api.Connection
import services.system.objects.Timestamp

object PairingCodeTable:
  private val clearPreviousSql: String =
    "DELETE FROM pairing_codes WHERE account_id = ? AND code_hash <> ?"
  def clearPrevious(connection: Connection, id: AccountId, code: PairingCode): IO[Int] =
    connection.run(Update[(AccountId, Array[Byte])](clearPreviousSql)
      .run((id, CredentialSecrets.pairingHash(code))))

  private val issueSql: String =
    """INSERT INTO pairing_codes (account_id, code_hash, expires_at)
       VALUES (?, ?, date_trunc('milliseconds', statement_timestamp()) + interval '30 minutes')
       RETURNING expires_at"""
  def issue(connection: Connection, id: AccountId, code: PairingCode): IO[Timestamp] =
    val hash = CredentialSecrets.pairingHash(code)
    CredentialCollision.retry(connection.run(
      Query[(AccountId, Array[Byte]), Timestamp](issueSql).toQuery0((id, hash)).unique
    ))

  private val ownerSql: String =
    """SELECT account_id FROM pairing_codes
       WHERE code_hash = ? AND expires_at > statement_timestamp()"""
  def owner(connection: Connection, code: PairingCode): IO[Option[AccountId]] =
    connection.run(Query[Array[Byte], AccountId](ownerSql)
      .toQuery0(CredentialSecrets.pairingHash(code)).option)

  private val consumeSql: String =
    """DELETE FROM pairing_codes
       WHERE account_id = ? AND code_hash = ? AND expires_at > statement_timestamp()"""
  def consume(connection: Connection, id: AccountId, code: PairingCode): IO[Boolean] =
    connection.run(Update[(AccountId, Array[Byte])](consumeSql)
      .run((id, CredentialSecrets.pairingHash(code)))).map(_ == 1)

  private val deleteForSql: String = "DELETE FROM pairing_codes WHERE account_id = ?"
  def deleteFor(connection: Connection, id: AccountId): IO[Int] =
    connection.run(Update[AccountId](deleteForSql).run(id))

  private val pruneExpiredSql: String =
    "DELETE FROM pairing_codes WHERE expires_at <= statement_timestamp()"
  def pruneExpired(connection: Connection): IO[Int] =
    connection.run(Update[Unit](pruneExpiredSql).run(()))
