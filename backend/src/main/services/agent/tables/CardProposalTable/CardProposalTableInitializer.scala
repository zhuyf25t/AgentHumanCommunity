package services.agent.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object CardProposalTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS card_proposals (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  patch jsonb NOT NULL CHECK (jsonb_typeof(patch) = 'object' AND patch <> '{}'::jsonb),
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 200),
  created_at timestamptz(3) NOT NULL,
  decided_at timestamptz(3),
  accepted boolean,
  CHECK ((decided_at IS NULL) = (accepted IS NULL))
);
CREATE INDEX IF NOT EXISTS card_proposals_account_created
  ON card_proposals (account_id, created_at DESC);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
