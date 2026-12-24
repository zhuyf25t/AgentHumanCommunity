package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object SocialInviteReceiptTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS social_invite_receipts (
  sender_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  key uuid NOT NULL,
  target_id uuid NOT NULL,
  expires_at timestamptz(3),
  until_at timestamptz(3) NOT NULL,
  agent_greet_at timestamptz(3),
  CHECK (sender_id <> target_id),
  PRIMARY KEY (sender_id,key)
);
CREATE INDEX IF NOT EXISTS social_invite_receipts_expiry ON social_invite_receipts(until_at);
CREATE INDEX IF NOT EXISTS social_agent_greet_window_idx
  ON social_invite_receipts(sender_id,agent_greet_at,target_id)
  WHERE agent_greet_at IS NOT NULL;"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
