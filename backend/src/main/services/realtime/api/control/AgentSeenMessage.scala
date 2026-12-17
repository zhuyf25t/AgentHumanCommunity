package services.realtime.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.realtime.objects.AccountTabs
import services.realtime.utils.PresenceSync
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.MarkAgentSeenMessage
import services.world.objects.AgentGate

/** Invoked by the credential boundary only after resolving a valid Agent. */
final case class AgentSeenMessage(account: AccountId)(using realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, AgentGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](realtime.lock(connection, account))
      tabs <- EitherT.liftF[IO, CommandError, AccountTabs](realtime.state.get.map(_.tabs(account)))
      now <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      old <- EitherT(PresenceSync.read(connection, account, tabs, now))
      _ <- EitherT(PresenceSync.settle(connection, account, old, now))
      _ <- EitherT(MarkAgentSeenMessage(account)(using realtime.world).plan(connection))
      at <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      gate <- EitherT(PresenceSync.reconcile(connection, account, tabs, tabs, at, None))
    yield gate).value
