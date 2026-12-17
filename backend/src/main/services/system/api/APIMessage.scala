package services.system.api

import cats.effect.IO

/** Inputs are constructor fields. The outer transaction supplies the scope. */
trait APIMessage[A]:
  def plan(connection: Connection): IO[A]
