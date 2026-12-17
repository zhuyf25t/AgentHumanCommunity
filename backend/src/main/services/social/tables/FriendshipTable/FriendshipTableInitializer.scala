package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object FriendshipTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS friendships (
  a uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  b uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('temporary','permanent')),
  created_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3),
  PRIMARY KEY (a,b),
  CHECK (a < b),
  CHECK ((tier = 'temporary') = (expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS friendships_b_idx ON friendships(b);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
