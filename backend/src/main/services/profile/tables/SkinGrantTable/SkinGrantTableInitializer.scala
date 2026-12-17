package services.profile.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object SkinGrantTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS skin_grants (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  skin_id text NOT NULL CHECK (skin_id COLLATE "C" ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND skin_id <> 'default'),
  PRIMARY KEY (account_id, skin_id)
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
