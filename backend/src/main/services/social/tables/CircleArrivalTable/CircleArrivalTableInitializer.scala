package services.social.tables

import cats.effect.IO
import doobie.Update0
import services.system.api.Connection

object CircleArrivalTableInitializer:
  private val initializeSql: String =
    """CREATE TABLE IF NOT EXISTS circle_arrivals (
  circle_id uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  agent boolean NOT NULL,
  PRIMARY KEY (circle_id, account_id),
  CHECK (account_id <> sender_id)
);
CREATE INDEX IF NOT EXISTS circle_arrivals_pair_idx ON circle_arrivals(sender_id,account_id);"""

  def initialize(connection: Connection): IO[Unit] =
    connection.run(Update0(initializeSql, None).run).void
