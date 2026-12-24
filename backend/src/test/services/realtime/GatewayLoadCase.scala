package services.realtime

import cats.effect.{IO, IOApp, Resource}
import cats.effect.implicits.*
import cats.syntax.all.*
import io.circe.Json
import io.circe.syntax.*
import scala.concurrent.duration.*
import services.identity.objects.AccountId
import services.realtime.objects.{ClientFrame, PageGrant, ServerFrame}
import services.system.BoundaryHttp
import services.system.BoundaryHttp.{Fields, Page, pilot}
import services.world.objects.{AgentGate, Facing, SelfStatus, TeleportRequest, Tile, WalkInput, WalkSeq, AvatarRevision}

/** The load target owns its loopback server, database, map, and client connections.
  * Each send must be acknowledged by the same avatar in the same world revision. */
object GatewayLoadCase extends IOApp.Simple:
  private val clients = 16
  private val steps = 12
  private final case class Login(id: AccountId, cookie: Fields):
    override def toString: String = "gateway test login"
  private final case class Player(page: Page, id: AccountId, version: AvatarRevision, start: Tile, auth: Fields):
    override def toString: String = "gateway test player"
  private final case class Result(ack: FiniteDuration, tile: Tile, rosters: Int, visible: Int)

  private def register(http: BoundaryHttp, n: Int): IO[Login] =
    val handle = s"load_player_$n"
    val registration = Json.obj("email" -> s"$handle@example.test".asJson, "handle" -> handle.asJson,
      "password" -> "Loopback-Load93".asJson)
    http.post("identity/register", body = Some(registration.noSpaces)).map { reply =>
      require(reply.status == 200 && reply.cookies.size == 1, s"load registration HTTP ${reply.status}")
      val id = reply.json.hcursor.downField("account").get[AccountId]("id").fold(throw _, identity)
      Login(id, List("Cookie" -> reply.cookies.head.takeWhile(_ != ';')))
    }

  private def connect(http: BoundaryHttp, login: Login): Resource[IO, Player] =
    http.socket(login.cookie).evalMap { socket =>
      for
        welcome <- socket.next
        data = welcome match
          case ServerFrame.Welcome(PageGrant.Pilot(lease), _, gate) => lease -> gate.presence.revision
          case _ => throw new AssertionError("Missing initial Pilot grant")
        body = Json.obj("zoneId" -> "jinchunyuan".asJson, "expected" -> data._2.asJson)
        auth = login.cookie ++ pilot(data._1.toString)
        response <- http.post("world/enter", auth, Some(body.noSpaces))
        _ = require(response.status == 200, s"load enter HTTP ${response.status}")
        gate = response.read[AgentGate]
        _ = require(gate.presence.scene.nonEmpty)
        initial <- waitFor(socket, login.id, gate.presence.revision, None)
      yield Player(socket, login.id, gate.presence.revision, initial.tile, auth)
    }

  /** A Passing avatar may legitimately return to its protected tile on StopWalk.
    * Assign a disjoint 2x2 circuit to each player through the normal HTTP endpoint
    * so every measured move has exactly one legal landing and Stop must stay put.
    * Keep random entrants already on a circuit origin there, freeing only other cells.
    */
  private def position(http: BoundaryHttp, players: List[Player]): IO[List[Player]] =
    val anchors = (for y <- 1 to 7 by 2; x <- 1 to 7 by 2 yield Tile(x, y)).toList
    val (ready, pending) = players.partition(p => anchors.contains(p.start))
    val available = anchors.filterNot(ready.map(_.start).toSet)
    require(available.size == pending.size && players.map(_.start).distinct.size == clients)
    pending.zip(available).parTraverse { case (player, target) =>
      def newVersion: IO[AvatarRevision] = player.page.next.flatMap {
        case ServerFrame.GateChanged(gate) if gate.presence.revision != player.version =>
          IO.pure(gate.presence.revision)
        case _: ServerFrame.RoleChanged => IO.raiseError(new AssertionError("Lost pilot during setup"))
        case _ => IO.defer(newVersion)
      }
      for
        reply <- http.post("world/teleport", player.auth,
          Some(TeleportRequest(player.version, target).asJson.noSpaces))
        _ = require(reply.status == 200, s"load teleport HTTP ${reply.status}")
        self = reply.read[SelfStatus].avatar
        _ = require(self.accountId == player.id && self.location.tile == target, "Wrong HTTP landing")
        version <- newVersion.timeout(20.seconds)
        initial <- waitFor(player.page, player.id, version, None)
        _ = require(initial.tile == target, "WebSocket landing differs from HTTP")
      yield player.copy(version = version, start = target)
    }.map(ready ++ _)

  private def waitFor(
    socket: Page, id: AccountId, revision: AvatarRevision, expected: Option[WalkSeq]
  ): IO[Result] =
    def receive(rosters: Int, visible: Int): IO[Result] =
      socket.next.flatMap {
        case ServerFrame.Status(`revision`, status, through) if through == expected =>
          require(status.avatar.accountId == id, "Wrong recipient for load status")
          IO.pure(Result(Duration.Zero, status.avatar.location.tile, rosters, visible))
        case ServerFrame.Roster(`revision`, avatars) =>
          require(!avatars.exists(_.accountId == id), "Roster exposed self")
          receive(rosters + 1, visible.max(avatars.size))
        case _: ServerFrame.RoleChanged =>
          IO.raiseError(new AssertionError("Load client unexpectedly lost its Pilot grant"))
        case _ => receive(rosters, visible)
      }
    receive(0, 0).timeout(20.seconds)

  private def send(player: Player, previous: Tile, index: Int): IO[Result] =
    val seq = WalkSeq.parse(index.toLong).fold(msg => throw new IllegalArgumentException(msg), identity)
    val (message, target): (ClientFrame, Tile) =
      if index > steps then ClientFrame.StopWalk(player.version, seq) -> previous
      else
        val (direction, next) = index % 4 match
          case 1 => Facing.E -> previous.copy(x = previous.x + 1)
          case 2 => Facing.S -> previous.copy(y = previous.y + 1)
          case 3 => Facing.W -> previous.copy(x = previous.x - 1)
          case _ => Facing.N -> previous.copy(y = previous.y - 1)
        ClientFrame.Walk(player.version, WalkInput(seq, direction)) -> next
    for
      before <- IO.monotonic
      _ <- player.page.text(message.asJson.noSpaces)
      result <- waitFor(player.page, player.id, player.version, Some(seq))
      after <- IO.monotonic
      distance = (result.tile.x - previous.x).abs + (result.tile.y - previous.y).abs
      _ = require(distance <= 1 && (index <= steps || distance == 0), "Non-contiguous movement")
      _ = require(result.tile == target, s"Step $index expected $target but reached ${result.tile}")
    yield result.copy(ack = after - before)

  private def walk(player: Player): IO[Vector[Result]] =
    (1 to steps + 1).toList.foldLeftM(Vector.empty[Result]) { (history, step) =>
      val previous = history.lastOption.fold(player.start)(_.tile)
      send(player, previous, step).map(history :+ _)
    }

  private def exercise(players: List[Player]): IO[Unit] =
    for
      start <- IO.monotonic
      results <- players.parTraverse(walk)
      end <- IO.monotonic
      all = results.flatten
      elapsed = all.map(_.ack.toMillis).sorted
      movement = players.zip(results).map { case (p, history) =>
        val positions = p.start +: history.map(_.tile)
        positions.zip(positions.drop(1)).count((a, b) => a != b)
      }.sum
      _ = require(all.size == clients * (steps + 1), "Missing walk or stop acknowledgement")
      _ = require(movement == clients * steps && results.forall(_.exists(_.rosters > 0)) && all.exists(_.visible > 0),
        "Expected real movement and populated projections")
      p95 = elapsed((elapsed.size * 95 + 99) / 100 - 1)
      _ <- IO.println(s"Gateway load: clients=$clients, ack=${all.size}, moved=$movement, " +
        s"rosters=${all.map(_.rosters).sum}, p95=${p95}ms, max=${elapsed.last}ms, total=${(end - start).toMillis}ms")
    yield ()

  override def run: IO[Unit] = BoundaryHttp.live.use { http =>
    for
      // Registration is outside the measured interval. All sessions coexist during the run.
      accounts <- (1 to clients).toList.traverse(register(http, _))
      _ <- accounts.parTraverse(connect(http, _)).use(players => position(http, players).flatMap(exercise))
      _ <- accounts.traverse_(account => http.post("identity/logout", account.cookie)
        .map(reply => require(reply.status == 204, "Load cleanup failed")))
    yield ()
  }
