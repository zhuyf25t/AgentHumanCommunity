package services.realtime.utils

import cats.effect.{IO, Ref}
import cats.syntax.all.*
import java.util.UUID
import org.http4s.websocket.WebSocketFrame
import scala.concurrent.duration.*
import services.identity.objects.{AccountId, SessionToken}
import services.realtime.objects.ConnectionId
import services.system.api.Connection
import services.system.objects.Timestamp
import services.world.objects.WalkSeq

private[realtime] final class Peer private (
  val id: ConnectionId,
  val account: AccountId,
  val out: Outbox,
  private[realtime] val matches: SessionToken => Boolean,
  private[realtime] val expiry: Connection => IO[Option[Timestamp]],
  private[realtime] val trace: Boolean,
  now: IO[Timestamp],
  access: Ref[IO, Peer.Access],
  lastSeen: Ref[IO, FiniteDuration],
  recent: Ref[IO, Vector[FiniteDuration]],
  lastSeq: Ref[IO, Option[WalkSeq]]
):
  // A single atomic transition protects both clocks and the first termination time.
  private[realtime] def confirm(started: FiniteDuration, expires: Timestamp): IO[Unit] =
    (now, IO.monotonic, out.isClosed).tupled.flatMap { case (at, tick, closed) =>
      val deadline = started + 3.seconds
      access.modify { current =>
        val good = current match
          case Peer.Access.New => true
          case Peer.Access.Verified(validBefore, verifiedUntil) => at.isBefore(validBefore) && tick < verifiedUntil
          case Peer.Access.Ended(_) => false
        if good && !closed && at.isBefore(expires) && tick < deadline
        then Peer.Access.Verified(expires, deadline) -> IO.unit
        else current -> invalidate
      }.flatten
    }

  private[realtime] def active(at: Timestamp): IO[Boolean] =
    (access.get, IO.monotonic, out.isClosed).mapN {
      case (Peer.Access.Verified(expires, until), tick, false) => at.isBefore(expires) && tick < until
      case _ => false
    }

  private[realtime] def ended: IO[Option[Timestamp]] = access.get.map {
    case Peer.Access.Ended(at) => Some(at)
    case _ => None
  }

  private[realtime] def terminate(frame: WebSocketFrame.Close): IO[Unit] = IO.uncancelable { _ =>
    now.flatMap { at =>
      access.modify {
        case prior @ Peer.Access.Ended(_) => prior -> false
        case _ => Peer.Access.Ended(at) -> true
      }.flatMap(first => out.close(frame).whenA(first))
    }
  }
  private[realtime] def invalidate: IO[Unit] = terminate(Outbox.denied)
  private[realtime] def touch(at: FiniteDuration): IO[Unit] = lastSeen.update(_.max(at))
  private[realtime] def timedOut(at: FiniteDuration, limit: FiniteDuration): IO[Boolean] =
    lastSeen.get.map(t => at - t >= limit)

  private[realtime] def allowText(at: FiniteDuration): IO[Boolean] =
    recent.modify { timestamps =>
      val window = timestamps.dropWhile(t => at - t >= 1.second)
      if window.size >= 15 then window -> false else (window :+ at) -> true
    }

  private[realtime] def freshStep(seq: WalkSeq): IO[Boolean] =
    lastSeq.get.map(_.forall(previous => summon[Ordering[WalkSeq]].lt(previous, seq)))

  private[realtime] def acceptStep(seq: WalkSeq): IO[Boolean] =
    lastSeq.modify {
      case prior @ Some(value) if summon[Ordering[WalkSeq]].gteq(value, seq) => prior -> false
      case _ => Some(seq) -> true
    }

  private[realtime] def deliver(job: IO[Unit]): IO[Unit] =
    now.flatMap(active).ifM(
      job.handleErrorWith(_ => terminate(Outbox.retry)) *> out.isClosed.ifM(terminate(Outbox.retry), IO.unit),
      invalidate
    )

private[realtime] object Peer:
  private enum Access:
    case New
    case Verified(validBefore: Timestamp, verifiedUntil: FiniteDuration)
    case Ended(at: Timestamp)

  private[realtime] def create(
    account: AccountId, matches: SessionToken => Boolean, expiry: Connection => IO[Option[Timestamp]],
    now: IO[Timestamp], trace: Boolean
  ): IO[Peer] =
    for
      id <- IO(ConnectionId.fromGenerated(UUID.randomUUID()))
      out <- Outbox.create
      access <- Ref.of[IO, Access](Access.New)
      lastSeen <- IO.monotonic.flatMap(Ref.of[IO, FiniteDuration])
      recent <- Ref.of[IO, Vector[FiniteDuration]](Vector.empty)
      seq <- Ref.of[IO, Option[WalkSeq]](None)
    yield new Peer(id, account, out, matches, expiry, trace, now, access, lastSeen, recent, seq)
