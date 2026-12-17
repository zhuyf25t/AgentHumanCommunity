package services.identity

import cats.effect.IO
import doobie.{Query, Update}
import services.identity.objects.{AccountId, AgentToken, PairingCode, SessionToken}
import services.identity.utils.CredentialSecrets
import services.system.api.Connection
import services.system.objects.Timestamp

/** Age accounts in a test transaction without changing the production table API. */
private[services] object AccountFixtures:
  private val setCreatedAtSql = "UPDATE accounts SET created_at = ? WHERE id = ?"
  def setCreatedAt(connection: Connection, id: AccountId, at: Timestamp): IO[Unit] =
    connection.run(Update[(Timestamp, AccountId)](setCreatedAtSql).run((at, id)))
      .flatMap(n => IO.raiseUnless(n == 1)(new IllegalStateException("Test account missing")))

  private val expireSessionsSql =
    "UPDATE human_sessions SET expires_at = statement_timestamp() - interval '1 second' WHERE account_id = ?"
  private[identity] def expireSessions(connection: Connection, id: AccountId): IO[Int] =
    connection.run(Update[AccountId](expireSessionsSql).run(id))

  private val expireCodeSql =
    "UPDATE pairing_codes SET expires_at = statement_timestamp() - interval '1 second' WHERE account_id = ?"
  private[identity] def expireCode(connection: Connection, id: AccountId): IO[Int] =
    connection.run(Update[AccountId](expireCodeSql).run(id))

  private val hasDigestsSql =
    """SELECT EXISTS (
      SELECT 1 FROM human_sessions s
      JOIN agent_links a ON a.account_id = s.account_id
      JOIN pairing_codes p ON p.account_id = a.account_id
      WHERE s.account_id = ? AND s.token_hash = ? AND a.token_hash = ? AND p.code_hash = ?
      AND s.expires_at BETWEEN statement_timestamp() + interval '719 hours'
                           AND statement_timestamp() + interval '721 hours'
      AND p.expires_at BETWEEN statement_timestamp() + interval '29 minutes'
                           AND statement_timestamp() + interval '31 minutes'
    )"""
  private[identity] def hasDigests(
    connection: Connection, id: AccountId, session: SessionToken, token: AgentToken, code: PairingCode
  ): IO[Boolean] =
    val params = (id, CredentialSecrets.sha256(session.value),
      CredentialSecrets.sha256(token.value), CredentialSecrets.sha256(code.value))
    connection.run(Query[(AccountId, Array[Byte], Array[Byte], Array[Byte]), Boolean](hasDigestsSql)
      .unique(params))
