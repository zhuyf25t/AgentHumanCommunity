package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object CircleMemberTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS circle_members (
  circle_id uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  joined_at timestamptz(3) NOT NULL,
  PRIMARY KEY (circle_id,account_id)
);
CREATE INDEX IF NOT EXISTS circle_members_account_idx ON circle_members(account_id);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
