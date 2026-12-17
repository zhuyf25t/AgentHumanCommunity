package services.community.tables

import cats.effect.IO
import doobie.Update0
import doobie.implicits.*
import services.system.api.Connection

object GlobalMuteTableInitializer:
  private val initializeSql: String = """
CREATE TABLE IF NOT EXISTS global_mutes (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  until timestamptz(3) NOT NULL,
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200)
);
""".trim

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
