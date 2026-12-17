package services.community.tables

import cats.effect.IO
import doobie.Update0
import doobie.implicits.*
import services.system.api.Connection

object ReportTableInitializer:
  private val initializeSql: String = """
CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY,
  reporter_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  target_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  target_handle text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('globalChat', 'player')),
  excerpt text CHECK (char_length(excerpt) BETWEEN 1 AND 200),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  created_at timestamptz(3) NOT NULL,
  handled_at timestamptz(3),
  CHECK ((kind = 'globalChat') = (excerpt IS NOT NULL)),
  CHECK (reporter_id IS NULL OR reporter_id <> target_id)
);
CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at);
CREATE INDEX IF NOT EXISTS reports_reporter ON reports (reporter_id, created_at);
""".trim

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
