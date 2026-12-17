package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object MissedRequestTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS missed_requests (
  arrival_seq bigint PRIMARY KEY,
  from_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  subject text NOT NULL,
  subject_id uuid,
  expires_at timestamptz(3),
  expired_at timestamptz(3) NOT NULL,
  CHECK (from_id <> to_id),
  CHECK (subject IN ('acquaint','promote','circle','group')),
  CHECK ((subject IN ('circle','group')) = (subject_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS missed_requests_inbox_idx
  ON missed_requests(to_id,expired_at DESC,arrival_seq DESC);
CREATE INDEX IF NOT EXISTS missed_requests_expiry_idx ON missed_requests(expired_at);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
