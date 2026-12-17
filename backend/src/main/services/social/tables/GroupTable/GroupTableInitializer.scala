package services.social.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object GroupTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS groups (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 24),
  owner_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  origin_circle_id uuid REFERENCES circles(id) ON DELETE CASCADE,
  created_at timestamptz(3) NOT NULL,
  vote_deadline timestamptz(3),
  vote_needed integer,
  dissolved_at timestamptz(3),
  CONSTRAINT group_vote_phase CHECK (
    (vote_deadline IS NULL AND vote_needed IS NULL)
    OR (vote_deadline IS NOT NULL AND vote_needed IS NOT NULL AND vote_needed > 0
        AND origin_circle_id IS NOT NULL AND dissolved_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS groups_one_vote_per_circle
  ON groups(origin_circle_id) WHERE vote_deadline IS NOT NULL;
CREATE INDEX IF NOT EXISTS groups_vote_deadlines
  ON groups(vote_deadline) WHERE vote_deadline IS NOT NULL;"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
