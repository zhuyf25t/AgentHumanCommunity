package ahc.services.realtime

import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Resource}
import cats.effect.std.Queue
import fs2.{Pipe, Stream}
import org.http4s.websocket.WebSocketFrame

/** Test sockets have independent read and write halves, just like the real websocket transport. */
private[services] object TestPongs:
  def resource(receive: Pipe[IO, WebSocketFrame, Unit], clock: IO[Timestamp],
               processed: Queue[IO, Timestamp], failed: Throwable => IO[Unit]): Resource[IO, WebSocketFrame.Ping => IO[Unit]] =
    for
      outbound <- Resource.eval(Queue.unbounded[IO, (WebSocketFrame.Pong, Timestamp)])
      writer = Stream.fromQueueUnterminated(outbound).evalMap { (pong, at) =>
        Stream.emit(pong: WebSocketFrame).through(receive).compile.drain *> processed.offer(at)
      }.compile.drain.handleErrorWith(failed)
      _ <- Resource.make(writer.start)(_.cancel)
    yield ping => clock.flatMap(at => outbound.offer((WebSocketFrame.Pong(ping.data), at)))
