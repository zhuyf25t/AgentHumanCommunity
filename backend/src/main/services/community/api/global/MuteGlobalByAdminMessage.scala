package services.community.api

import cats.data.EitherT
import cats.effect.IO
import services.community.tables.GlobalMuteTable
import services.identity.objects.Handle
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, JsonConventions, Timestamp}

/** Local administration only. The duration starts after the target's account lock is acquired. */
final case class MuteGlobalByAdminMessage(handle: Handle, hours: Int, reason: String)
    extends APIMessage[Either[CommandError, Timestamp]]:
  override def plan(connection: Connection): IO[Either[CommandError, Timestamp]] =
    if hours < 1 || hours > 8760 then
      IO.pure(Left(CommandError.Invalid("hours", "Expected 1 to 8760 hours")))
    else if !JsonConventions.validText(reason) then
      IO.pure(Left(CommandError.Invalid("reason", "Invalid moderation note")))
    else
      val missing: CommandError = CommandError.NotFound("account")
      val note = reason.substring(0, reason.offsetByCodePoints(0,
        math.min(200, reason.codePointCount(0, reason.length))))
      (for
        id <- EitherT.fromOptionF(AccountTable.idByHandle(connection, handle), missing)
        exists <- EitherT.liftF(AccountTable.lock(connection, id))
        _ <- EitherT.cond[IO](exists, (), missing)
        now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
        until = now.plusSeconds(hours * 3600L)
        _ <- EitherT.liftF(GlobalMuteTable.upsert(connection, id, until, note))
      yield until).value
