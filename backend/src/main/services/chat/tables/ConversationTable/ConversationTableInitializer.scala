package services.chat.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object ConversationTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('direct', 'circle', 'group')),
  created_at timestamptz(3) NOT NULL
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
