package services.community.tables

import cats.effect.IO
import doobie.Update0
import doobie.implicits.*
import services.system.api.Connection

object MapInvisibleTableInitializer:
  private val initializeSql: String = """
CREATE TABLE IF NOT EXISTS map_invisible (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE
);
""".trim

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
