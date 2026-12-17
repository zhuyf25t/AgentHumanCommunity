package services.identity.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object AccountTableInitializer:
  private val initializeSql: String =
    """CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY,
  email public.citext NOT NULL UNIQUE,
  handle text COLLATE "C" NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
  CHECK (char_length(email::text) BETWEEN 1 AND 254),
  CHECK (handle ~ '^[a-z0-9_]{3,20}$'),
  CHECK (password_hash <> '')
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
