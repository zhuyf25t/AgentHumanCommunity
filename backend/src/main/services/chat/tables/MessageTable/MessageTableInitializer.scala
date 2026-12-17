package services.chat.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object MessageTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS messages (
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq BETWEEN 1 AND 9007199254740991),
  author_id uuid REFERENCES accounts(id) ON DELETE RESTRICT,
  author_kind text NOT NULL CHECK (author_kind IN ('human', 'agent', 'system')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  flags text[] NOT NULL,
  sent_at timestamptz(3) NOT NULL,
  idempotency_key uuid,
  PRIMARY KEY (conversation_id, seq),
  UNIQUE (author_id, idempotency_key),
  CHECK ((author_kind = 'system') = (author_id IS NULL)),
  CHECK ((author_kind = 'system') = (idempotency_key IS NULL))
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
