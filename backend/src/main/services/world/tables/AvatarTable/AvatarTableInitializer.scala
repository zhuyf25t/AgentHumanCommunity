package services.world.tables

import cats.effect.IO
import doobie.Update
import services.system.api.Connection

object AvatarTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS avatars (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  delegation text NOT NULL CHECK (delegation IN ('human', 'agent')),
  mp double precision NOT NULL CHECK (mp >= 0 AND mp < 'Infinity'::double precision),
  mp_at timestamptz(3) NOT NULL,
  hp integer NOT NULL CHECK (hp >= 0),
  hp_at timestamptz(3) NOT NULL,
  social_cooldown_until timestamptz(3)
);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update[Unit](initializeSql).run(())).void
