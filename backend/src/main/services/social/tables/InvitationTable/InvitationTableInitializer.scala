package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object InvitationTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS invitations (
  arrival_seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  subject text NOT NULL,
  subject_id uuid,
  expires_at timestamptz(3),
  queued boolean NOT NULL DEFAULT false,
  CHECK (from_id <> to_id),
  CHECK (subject IN ('acquaint','promote','circle','group')),
  CHECK ((subject IN ('circle','group')) = (subject_id IS NOT NULL)),
  CHECK (subject NOT IN ('acquaint','promote') OR queued = (expires_at IS NULL)),
  CHECK (subject <> 'circle' OR expires_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS invitations_target_subject_idx
  ON invitations(to_id,subject,subject_id) WHERE subject IN ('circle','group');
CREATE UNIQUE INDEX IF NOT EXISTS invitations_pair_subject_idx
  ON invitations(from_id,to_id,subject) WHERE subject IN ('acquaint','promote');
CREATE INDEX IF NOT EXISTS invitations_to_idx ON invitations(to_id);
CREATE INDEX IF NOT EXISTS invitations_queue_idx ON invitations(to_id,arrival_seq) WHERE queued;
CREATE INDEX IF NOT EXISTS invitations_subject_idx
  ON invitations(subject,subject_id,to_id) WHERE subject IN ('circle','group');"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
