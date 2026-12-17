package services.social.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object GroupMemberTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS group_members (
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  joined_at timestamptz(3) NOT NULL,
  join_seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  PRIMARY KEY (group_id,account_id)
);
CREATE INDEX IF NOT EXISTS group_members_account_idx ON group_members(account_id);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
