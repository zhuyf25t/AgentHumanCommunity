package services.realtime.utils

import cats.effect.{Deferred, IO, Ref}
import cats.effect.std.{Mutex, Queue}
import cats.syntax.all.*
import fs2.Stream
import io.circe.syntax.*
import org.http4s.websocket.WebSocketFrame
import services.realtime.objects.ServerFrame

private[realtime] final class Outbox(
  queue: Queue[IO, WebSocketFrame],
  closed: Deferred[IO, WebSocketFrame.Close],
  writer: Mutex[IO],
  lastMotion: Ref[IO, Option[ServerFrame.Status]]
):
  private[realtime] def close(frame: WebSocketFrame.Close): IO[Unit] =
    closed.complete(frame).void
  private[realtime] def isClosed: IO[Boolean] = closed.tryGet.map(_.isDefined)

  private def write(job: IO[Unit]): IO[Unit] =
    writer.lock.surround(isClosed.ifM(IO.unit, job.handleErrorWith(_ => close(Outbox.retry))))

  private def enqueue(frame: WebSocketFrame): IO[Boolean] =
    queue.tryOffer(frame).flatTap(ok => close(Outbox.retry).unlessA(ok))

  // Encode before the first offer. A failed batch cannot leave a partially decoded grant.
  private def send(frames: List[ServerFrame]): IO[Unit] =
    IO(frames.map(f => f -> WebSocketFrame.Text(f.asJson.noSpaces))).flatMap { encoded =>
      encoded.traverse_ { case (value, frame) =>
        isClosed.ifM(IO.unit, enqueue(frame).flatMap {
          case true => value match
            case status: ServerFrame.Status => lastMotion.set(Some(status))
            case _ => IO.unit
          case false => IO.unit
        })
      }
    }

  private[realtime] def batch(frames: List[ServerFrame]): IO[Unit] = write(send(frames))
  private[realtime] def ping(): IO[Unit] = write(enqueue(WebSocketFrame.Ping()).void)
  private[realtime] def pong(frame: WebSocketFrame.Pong): IO[Unit] = write(enqueue(frame).void)

  private[realtime] def motion(status: Option[ServerFrame.Status]): IO[Unit] =
    write(status match
      case None => lastMotion.set(None)
      case Some(next) =>
        lastMotion.get.flatMap { previous =>
          val unchanged = previous.exists { old =>
            old.revision == next.revision && old.resolvedThrough == next.resolvedThrough &&
              old.self.avatar == next.self.avatar && old.self.route == next.self.route &&
              old.self.socialCooldownUntil == next.self.socialCooldownUntil
          }
          send(List(next)).unlessA(unchanged)
        }
    )

  private def next: IO[WebSocketFrame] = closed.tryGet.flatMap {
    case Some(frame) => IO.pure(frame)
    case None => IO.race(closed.get, queue.take).flatMap {
      case Left(frame) => IO.pure(frame)
      case Right(frame) => closed.tryGet.map(_.getOrElse(frame))
    }
  }

  private[realtime] def stream: Stream[IO, WebSocketFrame] =
    Stream.repeatEval(next).takeThrough {
      case _: WebSocketFrame.Close => false
      case _ => true
    }

private[realtime] object Outbox:
  private def code(value: Int): WebSocketFrame.Close =
    WebSocketFrame.Close(value).fold(error => throw error, identity)
  private[realtime] val retry = code(1013)
  private[realtime] val denied = code(1008)
  private[realtime] val malformed = code(1003)
  private[realtime] def create: IO[Outbox] =
    for
      queue <- Queue.bounded[IO, WebSocketFrame](128)
      closed <- Deferred[IO, WebSocketFrame.Close]
      writer <- Mutex[IO]
      motion <- Ref.of[IO, Option[ServerFrame.Status]](None)
    yield new Outbox(queue, closed, writer, motion)
