package services.profile.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object PlayerCardTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS player_cards (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 16),
  skin_id text NOT NULL DEFAULT 'default'
    CHECK (skin_id COLLATE "C" ~ '^[a-z0-9]+([._-][a-z0-9]+)*$'),
  bio text NOT NULL CHECK (char_length(bio) <= 140),
  tags text[] NOT NULL CHECK (
    cardinality(tags) <= 8 AND COALESCE(array_ndims(tags), 1) = 1
    AND array_position(tags, NULL) IS NULL
  ),
  college text CHECK (char_length(college) BETWEEN 1 AND 20),
  campus_identity text CHECK (campus_identity IN (
    'Undergraduate', 'MastersStudent', 'DoctoralStudent', 'Staff', 'Alumni'
  )),
  about text CHECK (char_length(about) BETWEEN 1 AND 500),
  updated_at timestamptz(3) NOT NULL
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
