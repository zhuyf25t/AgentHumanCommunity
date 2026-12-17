package services.realtime.api

import cats.effect.IO
import cats.syntax.all.*
import services.realtime.objects.ServerFrame
import services.system.api.{Connection, LiveCapable, NoRequestMessage}
import services.system.objects.CommandError

/** Notify welcomed tabs only. Consumers re-read the public map under their own credentials. */
final case class NotifyCampusMessage()(using realtime: RealtimeRuntime)
    extends NoRequestMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    realtime.state.get.flatMap { state =>
      state.accounts.keys.toList.sorted.traverse_ { account =>
        realtime.lockOnly(connection, account) *>
          connection.afterCommit(realtime.state.get.flatMap(_.recipients(account).traverse_(peer =>
            peer.deliver(peer.out.batch(List(ServerFrame.CampusChanged))))))
      }
    }.as(Right(()))
