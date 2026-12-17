package services.realtime.api

import cats.effect.IO
import services.realtime.objects.{BusItem, Event}
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.CommandError
import services.world.objects.WorldEvent

/** Only called by committed producers. Reject authority changes with a foreign audience. */
final case class PublishRealtimeMessage(item: BusItem)(using realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val invalid = CommandError.Invalid("audience", "Expected account owner only")
    item match
      case BusItem.Domain(ids, _) if ids.isEmpty => IO.pure(Right(()))
      case BusItem.Domain(ids, Event.World(WorldEvent.GateChanged(id, _))) if ids != Set(id) =>
        IO.pure(Left(invalid))
      case BusItem.Domain(ids, Event.World(WorldEvent.ControlChanged(id, _))) if ids != Set(id) =>
        IO.pure(Left(invalid))
      case _ => realtime.bus.publish(item).onError { case _ =>
        IO.println(s"realtime publication failed, kind=${item.productPrefix}")
      }.as(Right(()))
