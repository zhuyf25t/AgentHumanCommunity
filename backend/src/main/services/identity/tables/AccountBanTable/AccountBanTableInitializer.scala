package services.identity.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object AccountBanTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS account_bans (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  until timestamptz(3) NOT NULL,
  reason text NOT NULL DEFAULT ''
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
