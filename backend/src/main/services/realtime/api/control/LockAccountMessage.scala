package services.realtime.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Maintenance may evacuate a zone without impersonating a user or acquiring a pilot grant. */
final case class LockAccountMessage(account: AccountId)(using realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    realtime.lock(connection, account).as(Right(()))
