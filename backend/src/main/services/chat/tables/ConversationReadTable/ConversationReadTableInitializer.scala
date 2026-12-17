package services.chat.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object ConversationReadTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS conversation_reads (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  last_read_seq bigint NOT NULL CHECK (last_read_seq BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (account_id, conversation_id)
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
