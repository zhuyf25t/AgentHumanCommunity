package services.realtime

import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json
import io.circe.syntax.*
import org.http4s.Method
import scala.concurrent.duration.*
import services.identity.objects.Actor
import services.realtime.objects.*
import services.system.BoundaryHttp
import services.system.BoundaryHttp.{Fields, Page, origin, pilot}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.objects.*

/** Real loopback network, isolated PostgreSQL and actual game ticks. */
private[realtime] object SocketRoundTrip:
  private def waitFor[A](page: Page)(accept: PartialFunction[ServerFrame, A]): IO[A] =
    def loop: IO[A] = page.next.flatMap(frame => accept.lift(frame).fold(IO.defer(loop))(IO.pure))
    loop.timeout(12.seconds)

  private def lease(grant: PageGrant): PilotLeaseId = grant match
    case PageGrant.Pilot(id) => id
    case _ => throw new AssertionError("Expected pilot lease")

  private def reject(http: BoundaryHttp, fields: Fields, status: Int, path: String = "/ws"): IO[Unit] =
    http.synthetic(http.application(), Method.GET, path, fields).map(r => assert(r.status == status))

  private def seq(n: Long): WalkSeq = WalkSeq.parse(n).fold(s => throw new AssertionError(s), identity)

  private[realtime] def run: IO[Unit] = BoundaryHttp.live.use { http =>
    val name = "gateway_player"
    val registration = Json.obj("email" -> s"$name@example.test".asJson, "handle" -> name.asJson,
      "password" -> "Browser-Only93".asJson)
    val sameOrigin = List("Origin" -> origin)
    for
      registered <- http.post("identity/register", body = Some(registration.noSpaces))
      _ = assert(registered.status == 200 && registered.cookies.size == 1)
      id = registered.read[Actor].account.id
      cookie = registered.cookies.head.takeWhile(_ != ';')
      login = List("Cookie" -> cookie)
      _ <- reject(http, login, 403)
      _ <- reject(http, login ++ List("Origin" -> "https://example.invalid"), 403)
      _ <- reject(http, sameOrigin, 401)
      _ <- reject(http, sameOrigin ++ login ++ List("Authorization" -> "Bearer x"), 401)
      _ <- reject(http, sameOrigin ++ List("Cookie" -> s"$cookie; $cookie"), 401)
      _ <- reject(http, sameOrigin ++ login, 400, "/ws?view=home&view=home")
      _ <- http.socket(login, "?view=home").use { home =>
        for
          homeGrant <- home.welcome
          _ = assert(homeGrant == PageGrant.Monitor)
          _ <- http.socket(login).use { a =>
            for
              welcome <- a.next
              initial = welcome match
                case ServerFrame.Welcome(grant, _, gate) =>
                  assert(gate.presence.worldPages == 1 && gate.presence.scene.isEmpty)
                  (lease(grant), gate.presence.revision)
                case _ => throw new AssertionError("Missing initial welcome")
              zone = Json.obj("zoneId" -> "jinchunyuan".asJson, "expected" -> initial._2.asJson)
              entered <- http.post("world/enter", login ++ pilot(initial._1.toString), Some(zone.noSpaces))
              _ = assert(entered.status == 200)
              version = entered.read[AgentGate].presence.revision
              gate <- waitFor(a) { case ServerFrame.GateChanged(g) if g.presence.revision == version => g }
              _ = assert(gate.presence.scene.isDefined)
              before <- waitFor(a) { case ServerFrame.Status(`version`, self, None) => self }
              _ = assert(before.avatar.accountId == id)
              tile = before.avatar.location.tile
              direction = if tile.x < 10 then Facing.E else Facing.W
              walk: ClientFrame = ClientFrame.Walk(version, WalkInput(seq(7), direction))
              _ <- a.text(walk.asJson.noSpaces) *> a.text(walk.asJson.noSpaces)
              after <- waitFor(a) { case ServerFrame.Status(`version`, self, Some(n)) if n == seq(7) => self }
              _ = assert(after.avatar.location.tile.y == tile.y &&
                (after.avatar.location.tile.x - tile.x).abs == 1)
              stop: ClientFrame = ClientFrame.StopWalk(version, seq(8))
              _ <- a.text(stop.asJson.noSpaces)
              _ <- waitFor(a) { case ServerFrame.Status(`version`, _, Some(n)) if n == seq(8) => () }
              _ <- waitFor(a) { case ServerFrame.Roster(`version`, Nil) => () }
              _ <- http.socket(login).use { b =>
                for
                  grant <- b.welcome
                  _ = assert(grant == PageGrant.Occupied)
                  _ <- b.takeOver
                  newLease <- b.roleChanged.map(lease)
                  previous <- a.roleChanged
                  _ = assert(previous == PageGrant.Occupied && newLease != initial._1)
                  promoted <- waitFor(b) { case status: ServerFrame.Status => status }
                  _ = assert(promoted.resolvedThrough.isEmpty && promoted.revision != version)
                  stale <- http.post("world/enter", login ++ pilot(initial._1.toString), Some(zone.noSpaces))
                  _ = assert(stale.status == 403 && stale.read[CommandError] == CommandError.Forbidden(ForbiddenReason.Pilot))
                  _ <- a.takeOver
                  returned <- a.roleChanged.map(lease)
                  _ = assert(returned != initial._1 && returned != newLease)
                  mode <- b.roleChanged
                  _ = assert(mode == PageGrant.Occupied)
                  restored <- waitFor(a) { case status: ServerFrame.Status => status }
                  _ = assert(restored.resolvedThrough.isEmpty)
                  delegate = DelegationRequest(ControlChoice.Agent, restored.revision)
                  changed <- http.post("world/delegation", login, Some(delegate.asJson.noSpaces))
                  _ = assert(changed.status == 200)
                  watchers <- (a.roleChanged, b.roleChanged).tupled
                  _ = assert(watchers == (PageGrant.Monitor, PageGrant.Monitor))
                yield ()
              }
            yield ()
          }
        yield ()
      }
      logout <- http.post("identity/logout", login)
      _ = assert(logout.status == 204)
      _ <- reject(http, sameOrigin ++ login, 401)
    yield ()
  }
