package services.identity.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import services.identity.objects.{Account, AccountId, AgentToken, Email, Handle}
import services.identity.utils.{CredentialCollision, CredentialSecrets}
import services.system.api.Connection
import services.system.objects.Timestamp

object AgentLinkTable:
  private val agentAccountSql: String =
    """SELECT a.id, a.email::text, a.handle
       FROM agent_links l JOIN accounts a ON a.id = l.account_id
       WHERE l.token_hash = ?"""
  def agentAccount(connection: Connection, token: AgentToken): IO[Option[Account]] =
    connection.run(Query[Array[Byte], (AccountId, String, Handle)](agentAccountSql)
      .toQuery0(CredentialSecrets.agentHash(token)).option)
      .flatMap(_.traverse(row => IO.fromEither(readAccount(row).leftMap(new IllegalStateException(_)))))

  private val pairedAtSql: String = "SELECT paired_at FROM agent_links WHERE account_id = ?"
  def pairedAt(connection: Connection, id: AccountId): IO[Option[Timestamp]] =
    connection.run(Query[AccountId, Timestamp](pairedAtSql).toQuery0(id).option)

  private val rotateAgentTokenSql: String =
    """INSERT INTO agent_links (account_id, token_hash, paired_at)
       VALUES (?, ?, date_trunc('milliseconds', statement_timestamp()))
       ON CONFLICT (account_id) DO UPDATE
       SET token_hash = EXCLUDED.token_hash, paired_at = EXCLUDED.paired_at
       WHERE agent_links.token_hash <> EXCLUDED.token_hash"""
  def rotateAgentToken(connection: Connection, id: AccountId, token: AgentToken): IO[Boolean] =
    val hash = CredentialSecrets.agentHash(token)
    CredentialCollision.retry(connection.run(
      Update[(AccountId, Array[Byte])](rotateAgentTokenSql).run((id, hash))
    )).map(_ == 1)

  private val revokeAgentSql: String = "DELETE FROM agent_links WHERE account_id = ?"
  def revokeAgent(connection: Connection, id: AccountId): IO[Boolean] =
    connection.run(Update[AccountId](revokeAgentSql).run(id)).map(_ == 1)

  private def readAccount(row: (AccountId, String, Handle)): Either[String, Account] =
    val (id, raw, handle) = row
    Email.parse(raw).map(email => Account(id, email, handle))
