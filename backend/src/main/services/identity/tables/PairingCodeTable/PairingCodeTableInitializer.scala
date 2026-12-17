package services.identity.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object PairingCodeTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS pairing_codes (
  code_hash bytea PRIMARY KEY CHECK (octet_length(code_hash) = 32),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS pairing_codes_expiry_idx ON pairing_codes(expires_at);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
