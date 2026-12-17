package services.identity.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object HumanSessionTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS human_sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS human_sessions_account_idx ON human_sessions(account_id);
CREATE INDEX IF NOT EXISTS human_sessions_expiry_idx ON human_sessions(expires_at);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
