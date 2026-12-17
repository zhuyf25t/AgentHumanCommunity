package services.realtime.api

import cats.effect.{IO, Resource}
import fs2.Stream
import services.identity.objects.AccountId
import services.realtime.objects.BusDelivery
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.CommandError

/** The resource registers its independent cursor only while acquired. */
final case class SubscribeRealtimeMessage(account: Option[AccountId] = None)(using realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Resource[IO, Stream[IO, BusDelivery]]]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Resource[IO, Stream[IO, BusDelivery]]]] =
    IO.pure(Right(realtime.bus.subscribe(account, if account.isDefined then 256 else 4096)))
