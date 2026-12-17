package services.identity.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object InviteCodeTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS invite_codes (
  code text COLLATE "C" PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{6,16}$'),
  uses integer NOT NULL CHECK (uses BETWEEN 1 AND 10000),
  used integer NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND uses),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 60),
  created_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz(3)
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
