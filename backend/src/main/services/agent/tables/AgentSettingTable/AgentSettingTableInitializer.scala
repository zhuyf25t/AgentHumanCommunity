package services.agent.tables

import cats.effect.IO
import doobie.util.fragment.Fragment
import services.system.api.Connection

object AgentSettingTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS agent_settings (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz(3) NOT NULL
);"""
  def initialize(connection: Connection): IO[Unit] =
    connection.run(Fragment.const(initializeSql).update.run).void
