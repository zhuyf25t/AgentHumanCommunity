package services.realtime

import cats.effect.{IO, Ref, Resource}
import cats.syntax.all.*
import org.http4s.websocket.WebSocketFrame
import services.identity.api.ResolveActorMessage
import services.identity.objects.{ActorKind, SessionIssued, SessionToken}
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.*
import services.realtime.utils.{Peer, SocketProtocol}
import services.system.api.{Connection, Transactions}
import services.system.objects.{JsonConventions, Timestamp}

/** Resolve the actual session and obtain the lease from the committed Welcome. */
object PilotFixture:
  private[realtime] def connect(session: SessionIssued, page: PageKind)
      (using realtime: RealtimeRuntime, tx: Transactions): Resource[IO, Peer] =
    val allocate = for
      bound <- Ref.of[IO, Option[(SessionToken => Boolean, Connection => IO[Option[Timestamp]])]](None)
      actor <- tx.run(ResolveActorMessage(Some(session.session), None, Some(
        (matches, expires) => bound.set(Some((matches, expires))))))
      _ <- IO.raiseUnless(actor.contains(session.actor) && session.actor.via == ActorKind.Human)(
        new IllegalArgumentException("Human login required"))
      functions <- bound.get.flatMap(IO.fromOption(_)(new IllegalStateException("Missing session validation")))
      peer <- Peer.create(session.actor.account.id, functions._1, functions._2, realtime.now, false)
    yield peer
    Resource.eval(allocate).flatMap { peer =>
      SocketProtocol.open(peer, page).evalMap {
        case Left(reason) => IO.raiseError(new IllegalStateException(s"Tab rejected: $reason"))
        case Right(_) => IO.pure(peer)
      }
    }

  private[realtime] def read(peer: Peer): IO[ServerFrame] =
    peer.out.stream.take(1).compile.lastOrError.flatMap {
      case text: WebSocketFrame.Text => IO.fromEither(JsonConventions.decodeStrict[ServerFrame](text.str))
      case _ => IO.raiseError(new IllegalStateException("Expected a business frame"))
    }

  def open(session: SessionIssued)(using realtime: RealtimeRuntime, tx: Transactions): Resource[IO, PilotLeaseId] =
    connect(session, PageKind.World).flatMap { peer =>
      Resource.eval(read(peer)).flatMap {
        case ServerFrame.Welcome(PageGrant.Pilot(lease), _, _) =>
          peer.out.stream.compile.drain.background.as(lease)
        case _ => Resource.eval(IO.raiseError(new IllegalStateException("Expected a pilot Welcome")))
      }
    }
