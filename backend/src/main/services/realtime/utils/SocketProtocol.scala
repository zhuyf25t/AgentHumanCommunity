package services.realtime.utils

import cats.effect.{IO, Resource}
import cats.syntax.all.*
import fs2.{Pipe, Stream}
import org.http4s.websocket.WebSocketFrame
import scala.concurrent.duration.*
import services.identity.objects.{AccountId, SessionToken}
import services.realtime.api.*
import services.realtime.objects.*
import services.system.api.Connection
import services.system.objects.{CommandError, JsonConventions, Timestamp}

private[realtime] object SocketProtocol:
  private[realtime] def decodeFrame(text: String): Either[io.circe.Error, ClientFrame] =
    JsonConventions.decodeStrict[ClientFrame](text)

  private def trace(peer: Peer, message: => String)(using realtime: RealtimeRuntime): IO[Unit] =
    if peer.trace then realtime.now.flatMap(t => IO.println(s"ws ${peer.id} ${t.iso} $message"))
    else IO.unit

  private def close(peer: Peer)(using realtime: RealtimeRuntime): IO[Unit] =
    val retry = realtime.refresh.tryOffer(peer.account).void
    peer.invalidate *> realtime.tx.run(CloseTabMessage(peer.account, peer.id)).attempt.flatMap {
      case Right(Right(_)) => IO.unit
      case _ => retry
    } *> trace(peer, "closed")

  private[realtime] def open(peer: Peer, page: PageKind)
      (using realtime: RealtimeRuntime): Resource[IO, Either[CommandError, Unit]] =
    val register = Resource.make(realtime.opening.update(_.updated(peer.id, peer)))(
      _ => realtime.opening.update(_ - peer.id))
    Resource.makeFull[IO, Either[CommandError, Unit]] { poll =>
      val acquire = register.use(_ => realtime.tx.run(OpenTabMessage(peer, page)))
      poll(acquire).onCancel(peer.invalidate *> realtime.refresh.tryOffer(peer.account).void)
    } {
      case Right(_) => close(peer)
      case Left(_) => peer.invalidate
    }

  private def watchdog(peer: Peer)(using realtime: RealtimeRuntime): Stream[IO, Nothing] =
    Stream.awakeEvery[IO](100.millis).evalMap { _ =>
      for
        active <- realtime.now.flatMap(peer.active)
        idle <- IO.monotonic.flatMap(peer.timedOut(_, realtime.rules.connectionTimeoutSec.seconds))
        _ <- peer.invalidate.whenA(!active || idle)
      yield ()
    }.drain

  private def outbound(peer: Peer)(using realtime: RealtimeRuntime): Stream[IO, WebSocketFrame] =
    peer.out.stream.evalMap {
      case frame: WebSocketFrame.Close =>
        trace(peer, s"close code=${frame.closeCode}").as(frame: WebSocketFrame)
      case frame =>
        realtime.now.flatMap(peer.active).flatMap {
          case false => peer.invalidate.as(Outbox.denied: WebSocketFrame)
          case true =>
            val ack = frame match
              case text: WebSocketFrame.Text if peer.trace =>
                JsonConventions.decodeStrict[ServerFrame](text.str) match
                  case Right(ServerFrame.Status(_, who, through)) =>
                    trace(peer, s"ack=$through tile=${who.avatar.location.tile}")
                  case _ => IO.unit
              case _ => IO.unit
            ack.as(frame)
        }
    }.takeThrough {
      case _: WebSocketFrame.Close => false
      case _ => true
    }

  private[realtime] def session(
    account: AccountId, page: PageKind, trace: Boolean, matches: SessionToken => Boolean,
    expiry: Connection => IO[Option[Timestamp]]
  )(using realtime: RealtimeRuntime): Pipe[IO, WebSocketFrame, WebSocketFrame] =
    incoming => Stream.eval(Peer.create(account, matches, expiry, realtime.now, trace)).flatMap { peer =>
      Stream.resource(open(peer, page)).flatMap {
        case Left(_) => Stream.emit(Outbox.denied: WebSocketFrame)
        case Right(_) =>
          val input = incoming.evalMap(receive(peer, _)).onFinalize(peer.invalidate).drain
          Stream.eval(SocketProtocol.trace(peer, s"opened page=$page")).drain ++
            outbound(peer).concurrently(input).concurrently(watchdog(peer))
      }
    }

  private def dispatch(peer: Peer, frame: ClientFrame)(using realtime: RealtimeRuntime): IO[Unit] =
    realtime.state.get.flatMap { snapshot =>
      snapshot.tabs(peer.account).tabs.find(_.id == peer.id) match
        case None => peer.invalidate
        case Some(tab) =>
          val execute = frame match
            case walk: ClientFrame.Walk =>
              trace(peer, s"walk direction=${walk.input.direction} seq=${walk.input.seq}") *>
                realtime.tx.live(HandleInputMessage(peer.account, peer.id, tab.revision, walk))
            case stop: ClientFrame.StopWalk =>
              trace(peer, s"stop seq=${stop.seq}") *>
                realtime.tx.live(HandleInputMessage(peer.account, peer.id, tab.revision, stop))
            case ClientFrame.TakeOver =>
              realtime.tx.run(TakeOverMessage(peer.account, peer.id, tab.revision))
          execute.attempt.flatMap {
            case Right(Right(_)) => IO.unit
            case Right(Left(_)) => realtime.refresh.tryOffer(peer.account).void
            case Left(_) => peer.terminate(Outbox.retry)
          }
    }

  private[realtime] def receive(peer: Peer, frame: WebSocketFrame)(using realtime: RealtimeRuntime): IO[Unit] =
    realtime.now.flatMap(peer.active).flatMap {
      case false => peer.invalidate
      case true => IO.monotonic.flatMap { tick =>
        frame match
          case text: WebSocketFrame.Text =>
            peer.allowText(tick).flatMap {
              case false => peer.invalidate
              case true =>
                decodeFrame(text.str) match
                  case Left(_) => peer.terminate(Outbox.malformed)
                  case Right(input) => peer.touch(tick) *> dispatch(peer, input)
            }
          case ping: WebSocketFrame.Ping =>
            peer.touch(tick) *> peer.out.pong(WebSocketFrame.Pong(ping.data))
          case _: WebSocketFrame.Pong => peer.touch(tick)
          case close: WebSocketFrame.Close => peer.terminate(close)
          case _: WebSocketFrame.Binary | _: WebSocketFrame.Continuation =>
            peer.terminate(Outbox.malformed)
      }
    }
