package services.identity.api

import cats.effect.IO
import services.identity.objects.InviteCode
import services.identity.tables.InviteCodeTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Local-only stop preserves prior registrations and the invitation usage count. */
final case class StopInviteCodeMessage(code: InviteCode)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    InviteCodeTable.stop(connection, code)
      .map(found => Either.cond(found, (), CommandError.NotFound("invite")))

  override def toString: String = "StopInviteCodeMessage([已隐藏])"
