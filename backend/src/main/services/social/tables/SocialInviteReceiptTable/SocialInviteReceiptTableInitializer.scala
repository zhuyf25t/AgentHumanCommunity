package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object SocialInviteReceiptTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS social_invite_receipts (
  sender_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('acquaint','circle/invite','agent.act')),
  key uuid NOT NULL,
  action text NOT NULL,
  result text NOT NULL,
  until_at timestamptz(3) NOT NULL,
  agent_greet_target uuid,
  agent_greet_at timestamptz(3),
  CHECK ((agent_greet_target IS NULL AND agent_greet_at IS NULL) OR
         (scope = 'acquaint' AND agent_greet_target IS NOT NULL AND agent_greet_at IS NOT NULL)),
  PRIMARY KEY (sender_id,scope,key)
);
CREATE INDEX IF NOT EXISTS social_invite_receipts_expiry ON social_invite_receipts(until_at);
CREATE INDEX IF NOT EXISTS social_agent_greet_window_idx
  ON social_invite_receipts(sender_id,agent_greet_at,agent_greet_target)
  WHERE agent_greet_target IS NOT NULL;"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
