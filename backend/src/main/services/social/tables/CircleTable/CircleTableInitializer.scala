package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object CircleTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS circles (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by_agent boolean NOT NULL,
  scene_id text NOT NULL CHECK (btrim(scene_id) <> ''),
  center_x integer NOT NULL,
  center_y integer NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 24),
  phase text NOT NULL CHECK (phase IN ('proposed','forming','settled','dissolved')),
  deadline timestamptz(3),
  paused_at timestamptz(3),
  idle_since timestamptz(3),
  openness text CHECK (openness IN ('open','closed')),
  created_at timestamptz(3) NOT NULL,
  idempotency_key uuid NOT NULL,
  CHECK ((phase IN ('proposed','forming')) = (deadline IS NOT NULL)),
  CHECK ((phase = 'settled') = (openness IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS circles_creator_key_idx
  ON circles(creator_id,idempotency_key);
CREATE INDEX IF NOT EXISTS circles_live_idx ON circles(phase) WHERE phase <> 'dissolved';
CREATE INDEX IF NOT EXISTS circles_scene_live_idx
  ON circles(scene_id,created_at,id) WHERE phase <> 'dissolved';
CREATE INDEX IF NOT EXISTS circles_agent_window_idx
  ON circles(creator_id,created_at) WHERE created_by_agent;"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
