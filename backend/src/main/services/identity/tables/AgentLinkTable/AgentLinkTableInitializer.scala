package services.identity.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object AgentLinkTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS agent_links (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  paired_at timestamptz(3) NOT NULL
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
