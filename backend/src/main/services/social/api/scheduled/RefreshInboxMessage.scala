package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.social.utils.InvitationFlow
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.WorldRuntime

/** Refresh one inbox without exposing the inbox data or inspecting the player's position. */
final case class RefreshInboxMessage(account: AccountId)
    (using world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      found <- EitherT.liftF[IO, CommandError, Boolean](AccountTable.lock(connection, account))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT.liftF(if found then InvitationFlow.refresh(connection, account, now, world.gameRules).void
                         else IO.unit)
    yield ()).value
