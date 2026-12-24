package services.system

import cats.effect.{Deferred, IO}
import cats.syntax.all.*
import io.circe.Json
import io.circe.syntax.*
import org.http4s.Method
import scala.concurrent.duration.*
import services.profile.objects.{PlayerCard, SkinId}
import services.profile.tables.PlayerCardTable
import services.identity.objects.{Actor, ActorKind, AgentCredential, PairingCodeIssued}
import services.realtime.objects.PageGrant
import services.system.BoundaryHttp.{Fields, Reply, csrf, pilot}
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, ConflictReason, DeploymentMode, ForbiddenReason}
import services.system.routes.{Access, ApiRoute, ApiRouter, Execution, HttpErrors}
import services.world.api.EnterWorldMessage
import services.world.objects.{AgentGate, AvatarRecord, GameRules, SelfStatus, Tile}
import services.world.tables.AvatarTable

final class HttpBoundarySpec extends munit.CatsEffectSuite:
  override def munitIOTimeout: Duration = 3.minutes
  private val fixture = ResourceSuiteLocalFixture("isolated campus HTTP", BoundaryHttp.resource)
  override def munitFixtures = List(fixture)
  private def http = fixture()

  test("凭证与准入顺序")(admission())
  test("同一时刻限额原子扣减")(rate())
  test("回环、局域网与部署来源分别核验")(origin())
  test("六项真人空间操作均验证当前会话和操控页")(spatial())
  test("区分真人操作与 Agent 授权")(agentAccess())
  test("逐条核对 64 项 HTTP 操作和四类调用者")(matrix())
  test("每个封闭请求逐层拒绝未知键和伪造身份")(closedBodies())
  test("注销事务回滚时原始会话和操控页仍然有效")(rollback())
  test("路由校验后失去操控权，世界写事务仍复核租约")(handoff())

  private final case class Person(actor: Actor, session: Fields):
    override def toString: String = "test account"
    def id: String = actor.account.id.toString

  private def check(response: IO[Reply], expected: Int, operation: String): IO[Reply] =
    response.map { result =>
      assertEquals(result.status, expected, operation)
      result
    }

  private def expect(call: IO[Reply], expected: CommandError, operation: String): IO[Unit] =
    check(call, HttpErrors.status(expected).code, operation).map { reply =>
      assertEquals(reply.read[CommandError], expected, operation)
    }

  private def invalid(call: IO[Reply], field: String, operation: String): IO[Unit] =
    check(call, 400, operation).map { reply =>
      reply.read[CommandError] match
        case CommandError.Invalid(name, _) => assertEquals(name, field, operation)
        case _ => fail(s"$operation expected Invalid($field)")
    }

  private def paused(call: IO[Reply], operation: String): IO[Unit] =
    check(call, 423, operation).map { reply =>
      reply.read[CommandError] match
        case CommandError.Paused(reasons) => assert(reasons.nonEmpty, operation)
        case _ => fail(s"$operation expected Paused")
    }

  private def signIn(name: String, register: Boolean = true): IO[Person] =
    val action = if register then "register" else "login"
    val credentials = Json.obj("email" -> s"$name@example.test".asJson, "password" -> "Fixture-Only9".asJson)
    val body = if register then credentials.deepMerge(Json.obj("handle" -> name.asJson)) else credentials
    check(http.post(s"identity/$action", body = Some(body.noSpaces)), 200, action).map { result =>
      val actor = result.read[Actor]
      assertEquals(actor.via, ActorKind.Human)
      assertEquals(result.json.asObject.map(_.keys.toSet), Some(Set("account", "via")))
      assertEquals(result.cookies.size, 1)
      val cookie = result.cookies.head
      val parts = cookie.split(";").toList.map(_.trim)
      assert(parts.head.startsWith("ahc_session=") && parts.head.length > "ahc_session=".length)
      assert(Set("Path=/", "HttpOnly", "Max-Age=2592000", "SameSite=Strict").subsetOf(parts.toSet))
      assert(!parts.exists(_.startsWith("Domain=")))
      Person(actor, List("Cookie" -> parts.head))
    }

  private def pair(person: Person): IO[Fields] =
    for
      pass <- check(http.post("identity/pairing-code", person.session), 200, "issue")
      body = Json.obj("code" -> pass.read[PairingCodeIssued].code.asJson)
      valid <- check(http.post("identity/agent/pair", body = Some(body.noSpaces)), 200, "redeem")
      _ = assert(pass.noStore && valid.noStore, "One-time credentials must not be cached")
      _ = assert(valid.cookies.isEmpty)
    yield List("Authorization" -> s"Bearer ${valid.read[AgentCredential].token.value}")

  private def gate(fields: Fields): IO[AgentGate] =
    check(http.get("agent/gate", fields), 200, "gate").map(_.read[AgentGate])

  private def choice(person: Person, value: String): IO[AgentGate] =
    gate(person.session).flatMap { previous =>
      val body = Json.obj("choice" -> value.asJson, "expected" -> previous.presence.revision.asJson)
      check(http.post("world/delegation", person.session, Some(body.noSpaces)), 200, s"delegate $value")
        .map(_.read[AgentGate])
    }

  private def lease(grant: PageGrant): String = grant match
    case PageGrant.Pilot(value) => value.toString
    case _ => fail("Expected a Pilot grant")

  private def admission(): IO[Unit] =
    val outsider = CommandError.Unauthenticated
    for
      owner <- signIn("credential_a")
      second <- signIn("credential_a", register = false)
      _ = assertEquals(owner.actor, second.actor)
      _ = assert(owner.session != second.session)
      bearer <- pair(owner)
      _ <- expect(http.get("identity/me"), outsider, "anonymous")
      _ <- invalid(http.get("identity/me", owner.session ++ bearer), "credentials", "two credentials")
      _ <- invalid(http.get("identity/me", bearer ++ bearer), "credentials", "duplicate Bearer")
      duplicate = List("Cookie" -> List(owner, second).map(_.session.head._2).mkString("; "))
      _ <- invalid(http.get("identity/me", duplicate), "credentials", "duplicate Cookie")
      _ <- invalid(http.post("identity/logout", duplicate), "credentials", "ambiguous logout")
      _ <- check(http.get("identity/me", owner.session), 200, "rejected logout").void
      _ <- expect(http.post("agent/act", owner.session, Some(BoundarySamples.action)),
        CommandError.Forbidden(ForbiddenReason.AgentOnly), "human cannot act")
      _ <- checkDuplicates(owner, bearer)
      _ <- checkNumbers(owner)
      _ <- List[Fields](Nil, owner.session, owner.session).traverse_ { fields =>
        check(http.post("identity/logout", fields), 204, "idempotent logout").map { reply =>
          assertEquals(reply.body, "")
          assertEquals(reply.cookies.size, 1)
          assert(reply.cookies.head.startsWith("ahc_session=;") && reply.cookies.head.contains("Max-Age=0"))
        }
      }
      _ <- expect(http.get("identity/me", owner.session), outsider, "logged out")
      _ <- check(http.get("identity/me", second.session), 200, "other login")
      _ <- check(http.get("identity/me", bearer), 200, "paired Agent")
      _ <- check(http.post("identity/agent/revoke", second.session), 204, "revoke")
      _ <- expect(http.get("identity/me", bearer), outsider, "revoked credential")
    yield ()

  private def checkDuplicates(person: Person, agent: Fields): IO[Unit] =
    val escaped = "\\" + "u0073kinId"
    val raw = List(
      """{"expected":"default","skinId":"default","skinId":"student"}""",
      s"""{"expected":"default","skinId":"default","$escaped":"student"}"""
    )
    val valid = BoundarySamples.acquaintance
    val nested = BoundarySamples.action.replace("\"kind\":\"Body\"", "\"kind\":\"Body\",\"kind\":\"Body\"")
    def skin(body: String): IO[Reply] =
      http.send("PUT", "/api/v1/profile/card/skin", person.session, Some(body))
    def acquaintance(body: String) = http.post("social/friend/acquaint", person.session, Some(body))
    for
      _ <- check(skin("""{"expected":"default","skinId":"default"}"""), 200, "valid skin")
      _ <- raw.traverse_ { body =>
        invalid(skin(body), "body", "duplicate key") *>
          inspect(c => PlayerCardTable.cardOf(c, person.actor.account.id))
            .map(card => assertEquals(card.map(_.face.skinId), Some(SkinId.default)))
      }
      _ <- List(
        valid.dropRight(1) + ""","opening":"Hello"}""",
        valid.dropRight(1) + ""","opening":null}""",
        valid.dropRight(1) + s""","key":"${BoundarySamples.uuid}"}"""
      ).traverse_(body => invalid(acquaintance(body), "body", "unexpected or duplicate field"))
      _ <- acquaintance(valid).map(reply => admitted(reply, "valid greeting"))
      _ <- choice(person, "Agent")
      _ <- invalid(http.post("agent/act", agent, Some(nested)), "body", "nested kind")
      _ <- choice(person, "Human")
      _ <- invalid(http.post("identity/login", body = Some("""{"password":"never-echo-this"""))
        .map { reply =>
          assert(!reply.body.contains("never-echo-this"))
          reply
        }, "body", "truncated login")
    yield ()

  private def checkNumbers(person: Person): IO[Unit] =
    def answer(n: String) = http.post("agent/asks/answer", person.session,
      Some(s"""{"ask":"${BoundarySamples.uuid}","choice":$n}"""))
    val rules = GameRules.default.asJson
    for
      _ <- answer("1").map(reply => admitted(reply, "valid integer"))
      _ <- List("\"1\"", "2147483648", "1.5", "false", "null").traverse_(n =>
        invalid(answer(n), "body", "strict integer"))
      _ <- http.get(s"chat/history?conversation=${BoundarySamples.uuid}&limit=21", person.session)
        .map(reply => admitted(reply, "decimal query"))
      _ <- invalid(http.get(s"chat/history?conversation=${BoundarySamples.uuid}&limit=oops", person.session),
        "limit", "query limit")
      _ <- invalid(http.get("profile/card/not-an-id", person.session), "accountId", "path ID")
      _ = assert(rules.deepMerge(Json.obj("mpRegenPerSec" -> Json.fromDoubleOrNull(2.5))).as[GameRules].isRight)
      _ = assert(rules.deepMerge(Json.obj("mpRegenPerSec" -> "2.5".asJson)).as[GameRules].isLeft)
    yield ()

  private def rate(): IO[Unit] =
    def frozen(fields: Fields) = http.send("GET", "/api/v1/identity/me", fields, advance = false)
    def attempt(number: Int) =
      val path = List("identity/register", "identity/login", "identity/agent/pair")(number % 3)
      http.send("POST", s"/api/v1/$path", List("X-Forwarded-For" -> s"10.1.1.$number"),
        Some("{"), writeHeader = false, advance = false)
    for
      user <- signIn("rate_user")
      other <- signIn("rate_other")
      agent <- pair(user)
      another <- pair(other)
      _ <- http.clock.update(_ + 60000L)
      results <- List.fill(20)(frozen(agent)).parSequence
      _ = assertEquals(results.count(_.status == 200), 5)
      _ = assertEquals(results.count(_.status == 429), 15)
      _ <- check(frozen(another), 200, "independent account")
      _ <- check(frozen(user.session), 200, "independent human")
      _ <- http.clock.update(_ + 999L)
      _ <- expect(frozen(agent), CommandError.RateLimited(1L), "fraction retained")
      _ <- http.clock.update(_ + 1L)
      _ <- check(frozen(agent), 200, "refill")
      _ <- expect(frozen(agent), CommandError.RateLimited(1000L), "one refill")
      _ <- (1 to 10).toList.traverse_(n =>
        expect(attempt(n), CommandError.Forbidden(ForbiddenReason.Csrf), "pre-decode CSRF"))
      _ <- expect(attempt(11), CommandError.RateLimited(6000L), "shared IP before CSRF")
      _ <- http.clock.update(_ + 5999L)
      _ <- expect(attempt(12), CommandError.RateLimited(1L), "partial IP quota")
      _ <- http.clock.update(_ + 1L)
      _ <- expect(attempt(13), CommandError.Forbidden(ForbiddenReason.Csrf), "IP refill")
    yield ()

  private def origin(): IO[Unit] =
    val lan = http.application(http.config.copy(mode = DeploymentMode.LAN, assetRoot = None,
      serveWeb = true, trustProxy = false))
    val prod = http.application(http.config.copy(mode = DeploymentMode.Production, cookieSecure = true,
      publicOrigin = "https://campus.example.test"))
    val host = List("Host" -> "192.168.10.9:8765")
    val same = List("Origin" -> "http://192.168.10.9:8765")
    val different = List("Origin" -> "http://192.168.10.8:8765")
    val forbidden = CommandError.Forbidden(ForbiddenReason.Origin)
    def read(headers: Fields) = http.synthetic(lan, Method.GET, "/api/v1/health", headers)
    for
      account <- signIn("http_origin")
      card = s"profile/card/${account.id}"
      before <- check(http.get(card, account.session), 200, "own card")
      face = before.json.hcursor.downField("face").as[Json].fold(throw _, identity)
      updated = face.deepMerge(Json.obj("bio" -> "changed".asJson))
      body = Some(Json.obj("before" -> face, "after" -> updated).noSpaces)
      _ <- check(read(host), 200, "native LAN")
      _ <- check(read(host ++ same), 200, "same-origin LAN")
      _ <- check(read(List("Host" -> "127.0.0.1")), 200, "loopback LAN")
      _ <- List(Nil, host ++ host, host ++ different, host ++ same ++ same,
        host :+ ("Origin" -> "http://192.168.10.9:8766"),
        List("Host" -> "example.test")).traverse_(headers => expect(read(headers), forbidden, "LAN host"))
      _ <- expect(http.synthetic(lan, Method.PUT, "/api/v1/profile/card",
        host ++ different ++ csrf ++ account.session, body), forbidden, "LAN wrong origin")
      _ <- expect(http.synthetic(prod, Method.PUT, "/api/v1/profile/card",
        host ++ same ++ csrf ++ account.session, body), forbidden, "production wrong origin")
      _ <- expect(http.send("PUT", "/api/v1/profile/card", different ++ account.session, body),
        forbidden, "development wrong origin")
      _ <- List[Fields](Nil, csrf ++ csrf, List("X-AHC-CSRF" -> "0")).traverse_ { headers =>
        expect(http.send("PUT", "/api/v1/profile/card", headers ++ account.session, body, writeHeader = false),
          CommandError.Forbidden(ForbiddenReason.Csrf), "CSRF")
      }
      after <- check(http.get(card, account.session), 200, "unchanged card")
      _ = assertEquals(after.json, before.json)
      _ <- check(http.synthetic(prod, Method.PUT, "/api/v1/profile/card",
        account.session ++ csrf ++ List("Origin" -> "https://campus.example.test"), body), 200, "same origin")
      saved <- check(http.get(card, account.session), 200, "saved")
      _ = assertEquals(saved.json.hcursor.downField("face").focus, Some(updated))
      _ <- List(host, host ++ different, host ++ same ++ same).traverse_ { headers =>
        expect(http.synthetic(lan, Method.GET, "/ws", headers ++ account.session), forbidden, "LAN websocket")
      }
      _ <- expect(http.synthetic(prod, Method.GET, "/ws", host ++ same ++ account.session), forbidden, "prod websocket")
      _ <- expect(http.send("GET", "/ws", account.session ++ csrf), forbidden, "missing websocket origin")
      _ <- expect(http.send("GET", "/ws", account.session ++ different), forbidden, "wrong websocket origin")
      noPage <- gate(account.session)
      _ = assertEquals(noPage.presence.worldPages, 0)
      _ <- check(http.send("GET", "/assets/current.json"), 200, "independent assets")
      _ <- check(http.send("GET", "/"), 404, "disabled web")
      _ <- check(http.send("GET", "/skill/version.json"), 404, "disabled skill")
      _ <- check(http.get("unregistered"), 404, "unknown API")
      offline <- check(http.synthetic(http.application(health = IO.pure(false)), Method.GET, "/api/v1/health", Nil),
        503, "unhealthy")
      _ = assertEquals(offline.json, Json.obj("ok" -> false.asJson))
    yield ()

  /** Check rejected requests against the same stored avatar and gate. This also
    * catches a rejected request rotating the revision, renewing a lease or spending MP.
    */
  private def spatial(): IO[Unit] =
    for
      owner <- signIn("pilot_main")
      anotherLogin <- signIn("pilot_main", register = false)
      target <- signIn("pilot_target")
      targetAgent <- pair(target)
      _ <- http.socket(owner.session).evalMap(page => page.welcome.map(grant => (page, lease(grant))))
        .flatMap(first => http.socket(anotherLogin.session).map(second => (first, second))).use {
        case ((page, initial), second) =>
          for
            other <- second.welcome
            _ = assertEquals(other, PageGrant.Occupied)
            _ <- second.takeOver
            _ <- page.roleChanged.map(role => assertEquals(role, PageGrant.Occupied))
            secondary <- second.roleChanged.map(lease)
            _ <- page.takeOver
            _ <- second.roleChanged.map(role => assertEquals(role, PageGrant.Occupied))
            current <- page.roleChanged.map(lease)
            _ = assert(current != initial && current != secondary)
            _ <- http.socket(target.session).use { targetPage =>
              for
                foreign <- targetPage.welcome.map(lease)
                _ <- spatialActions(owner, anotherLogin, target, targetAgent, initial, secondary, current, foreign)
              yield ()
            }
          yield ()
      }
    yield ()

  private def spatialActions(owner: Person, anotherLogin: Person, target: Person, targetAgent: Fields,
                             initial: String, secondary: String, current: String, foreign: String): IO[Unit] =
    val required = CommandError.Forbidden(ForbiddenReason.Pilot)
    def exercise(operation: String, path: String, fields: Json): IO[Reply] =
      def payload(revision: String) = Some(fields.deepMerge(Json.obj("expected" -> revision.asJson)).noSpaces)
      def write(fields: Fields, body: Option[String]) = http.post(s"world/$path", fields, body)
      for
        before <- gate(owner.session)
        stored <- record(owner)
        body = payload(before.presence.revision.toString)
        active = owner.session ++ pilot(current)
        _ <- expect(http.send("POST", s"/api/v1/world/$path", active, body, writeHeader = false),
          CommandError.Forbidden(ForbiddenReason.Csrf), operation)
        _ <- invalid(write(active ++ pilot(current), body), "X-AHC-Pilot", s"$operation duplicate")
        _ <- invalid(write(owner.session ++ pilot("malformed"), body), "X-AHC-Pilot", s"$operation malformed")
        _ <- List(owner.session, owner.session ++ pilot(initial), owner.session ++ pilot(secondary),
          owner.session ++ pilot(foreign), anotherLogin.session ++ pilot(current)).traverse_(headers =>
            expect(write(headers, body), required, operation))
        _ <- expect(write(active, payload(BoundarySamples.stale)),
          CommandError.Conflict(ConflictReason.StaleWorld), operation)
        after <- gate(owner.session)
        _ = assertEquals(after, before, operation)
        unchanged <- record(owner)
        _ = assertEquals(unchanged, stored, operation)
        success <- check(write(active, body), 200, operation)
      yield success
    def at(x: Int, y: Int) = Json.obj("x" -> x.asJson, "y" -> y.asJson)
    def position(player: Person, lease: String, path: String, fields: Json) =
      gate(player.session).flatMap { current =>
        val body = fields.deepMerge(Json.obj("expected" -> current.presence.revision.asJson))
        check(http.post(s"world/$path", player.session ++ pilot(lease), Some(body.noSpaces)), 200, path)
      }
    val zone = Json.obj("zoneId" -> "auditorium".asJson)
    val entrance = Json.obj("entrance" -> at(50, 43))
    for
      _ <- exercise("EnterWorld", "enter", zone)
      diagonal <- exercise("Teleport", "teleport", Json.obj("target" -> at(51, 44)))
      _ = assertEquals(diagonal.read[SelfStatus].avatar.location.tile, Tile(51, 44))
      before <- gate(owner.session)
      balance <- record(owner)
      nonAdjacent = entrance.deepMerge(Json.obj("expected" -> before.presence.revision.asJson))
      _ <- invalid(http.post("world/portal", owner.session ++ pilot(current), Some(nonAdjacent.noSpaces)),
        "entrance", "diagonal tile is two steps away")
      after <- gate(owner.session)
      unchanged <- record(owner)
      _ = assertEquals(after, before)
      _ = assertEquals(unchanged, balance)
      _ <- exercise("MoveTo", "move-to", Json.obj("target" -> at(50, 44)))
      _ <- position(target, foreign, "enter", zone)
      _ <- position(target, foreign, "teleport", Json.obj("target" -> at(49, 44)))
      _ <- gate(targetAgent)
      _ <- choice(target, "Agent")
      active <- gate(targetAgent)
      _ = assert(active.blockers.isEmpty)
      _ <- exercise("Repel", "repel", Json.obj("target" -> target.actor.account.id.asJson))
      // Repel settles the prior walk at its own transaction time. Restore the
      // only legal door approach explicitly, independent of the elapsed time.
      approach <- position(owner, current, "teleport", Json.obj("target" -> at(50, 44)))
      _ = assertEquals(approach.read[SelfStatus].avatar.location.tile, Tile(50, 44))
      _ <- exercise("UsePortal", "portal", entrance)
      entered <- gate(owner.session)
      _ = assertEquals(entered.presence.scene.map(_.toString), Some("auditorium-hall"))
      _ <- exercise("LeaveWorld", "leave", Json.obj())
      left <- gate(owner.session)
      _ = assert(left.presence.scene.isEmpty)
    yield ()

  private def inspect[A](read: Connection => IO[A]): IO[A] =
    Main.requireSuccess(http.tx.run(new APIMessage[Either[CommandError, A]]:
      def plan(connection: Connection) = read(connection).map(Right(_))
    ))

  private def record(person: Person): IO[Option[AvatarRecord]] =
    inspect(connection => AvatarTable.find(connection, person.actor.account.id))

  private def agentAccess(): IO[Unit] =
    for
      owner <- signIn("agent_checks")
      agent <- pair(owner)
      own <- check(http.get("profile/self-card", agent), 200, "self-card while paused")
      _ = assertEquals(own.read[PlayerCard].accountId, owner.actor.account.id)
      _ <- paused(http.get(s"profile/card/${owner.id}", agent), "GetCard while paused")
      _ <- paused(http.get("agent/look", agent), "paused look")
      _ <- check(http.get("world/atlas", owner.session), 200, "atlas without Pilot")
      _ <- choice(owner, "Agent")
      open <- gate(agent)
      _ = assert(open.blockers.isEmpty)
      _ <- check(http.get("agent/look", agent), 200, "active look")
      _ <- invalid(http.get(s"agent/history?conversation=${BoundarySamples.uuid}&limit=21", agent),
        "limit", "agent history limit")
      body = Some(s"""{"expected":"${open.presence.revision}","zoneId":"auditorium"}""")
      _ <- invalid(http.post("world/enter", agent ++ pilot(BoundarySamples.uuid), body),
        "X-AHC-Pilot", "Agent mixed credentials")
      _ <- expect(http.send("POST", "/api/v1/world/enter", agent, body, writeHeader = false),
        CommandError.Forbidden(ForbiddenReason.Csrf), "Agent CSRF")
      fresh <- gate(agent)
      _ = assertEquals(fresh.presence.revision, open.presence.revision)
      _ = assert(fresh.presence.scene.isEmpty)
      _ <- check(http.post("world/enter", agent, body), 200, "Agent without Pilot")
      present <- gate(agent)
      _ = assert(present.presence.scene.isDefined)
      action = BoundarySamples.action.replace(BoundarySamples.stale, present.presence.revision.toString)
      _ <- check(http.post("agent/act", agent, Some(action)), 200, "delegated body action")
      _ <- expect(http.post("world/repel", agent, Some(BoundarySamples.bodies("Repel"))),
        CommandError.Forbidden(ForbiddenReason.HumanOnly), "Agent repel")
      _ <- choice(owner, "Take20")
      control <- gate(owner.session)
      blocked = BoundarySamples.action.replace(BoundarySamples.stale, control.presence.revision.toString)
      _ <- paused(http.post("agent/act", agent, Some(blocked)), "manual control blocks agent action")
      leave = Some(s"""{"expected":"${control.presence.revision}"}""")
      _ <- paused(http.post("world/leave", agent, leave), "owner control")
      _ <- expect(http.post("world/leave", owner.session, leave),
        CommandError.Forbidden(ForbiddenReason.Pilot), "owner still requires Pilot")
      still <- gate(owner.session)
      _ = assertEquals(still.presence.scene, control.presence.scene)
      _ = assertEquals(still.presence.revision, control.presence.revision)
      _ <- choice(owner, "Agent")
      resumed <- gate(agent)
      _ <- check(http.post("world/leave", agent, Some(s"""{"expected":"${resumed.presence.revision}"}""")),
        200, "leave as Agent")
    yield ()

  /** The valid wire input must reach the business operation. A missing target
    * is a domain failure, while a missing route or an access denial fails this check.
    */
  private def admitted(reply: Reply, operation: String): Unit =
    if reply.status != 200 && reply.status != 204 then
      assert(reply.status < 500 && reply.status >= 400, s"$operation returned ${reply.status}")
      val error = reply.read[CommandError]
      assertEquals(HttpErrors.status(error).code, reply.status, operation)
      error match
        case CommandError.Unauthenticated | CommandError.Paused(_) | CommandError.RateLimited(_) =>
          fail(s"$operation rejected credentials or quota")
        case CommandError.Invalid(field, _) if Set("body", "credentials", "X-AHC-Pilot")(field) =>
          fail(s"$operation rejected valid $field")
        case CommandError.Forbidden(reason) if Set(ForbiddenReason.HumanOnly, ForbiddenReason.AgentOnly,
              ForbiddenReason.Origin, ForbiddenReason.Csrf, ForbiddenReason.Pilot)(reason) =>
          fail(s"$operation rejected by $reason")
        case _ => ()

  private def invoke(route: ApiRoute, fields: Fields, body: Option[String]): IO[Reply] =
    val path = route.path.replace("{accountId}", BoundarySamples.uuid)
    http.send(route.method.method, path + BoundarySamples.query.getOrElse(route.operationId, ""), fields, body)

  private def matrix(): IO[Unit] =
    val routes = ApiRouter.apiMessages
    assertEquals(routes.size, 64)
    assertEquals(routes.map(_.operationId).toSet, BoundarySamples.policies.keySet)
    assertEquals(routes.filter(_.spatial).map(_.operationId).toSet, BoundarySamples.spatial)
    assert(routes.filter(_.spatial).forall(_.mode == Execution.Write))
    val restricted = CommandError.Forbidden(ForbiddenReason.HumanOnly)
    for
      user <- signIn("matrix_user")
      off <- signIn("matrix_off").flatMap(pair)
      onOwner <- signIn("matrix_on")
      on <- pair(onOwner)
      _ <- choice(onOwner, "Agent")
      _ <- http.socket(user.session).use { page =>
        page.welcome.flatMap { grant =>
          val validLease = pilot(lease(grant))
          // Logout revokes the session. Run it last so every preceding row uses a valid Cookie.
          routes.sortBy(_.operationId == "Logout").traverse_ { route =>
            val name = route.operationId
            val expected = BoundarySamples.policies(name)
            assertEquals(route.access, expected, name)
            def send(fields: Fields) = invoke(route, fields, BoundarySamples.bodies.get(name))
            def allowed(fields: Fields) = send(fields).map(reply => admitted(reply, name))
            val human = if route.spatial then user.session ++ validLease else user.session
            expected match
              case Access.Public => List(Nil, human, off, on).traverse_(allowed)
              case _ =>
                val anonymous = expect(send(Nil), CommandError.Unauthenticated, s"$name anonymous")
                val browser = expected match
                  case Access.Agent(_) =>
                    expect(send(human), CommandError.Forbidden(ForbiddenReason.AgentOnly), s"$name human")
                  case _ => allowed(human)
                val agents = expected match
                  case Access.Human => List(off, on).traverse_(headers => expect(send(headers), restricted, s"$name Agent"))
                  case _ =>
                    val closed = if expected.gated then paused(send(off), name) else allowed(off)
                    closed *> allowed(on)
                anonymous *> browser *> agents
          }
        }
      }
    yield ()

  private def closedBodies(): IO[Unit] =
    val bodyless = Set("Logout", "RevokeAgent", "IssuePairingCode")
    val routes = ApiRouter.apiMessages.filter(route =>
      route.method.method != "GET" && !bodyless(route.operationId))
    assertEquals(routes.map(_.operationId).toSet, BoundarySamples.bodies.keySet)
    for
      owner <- signIn("closed_user")
      delegate <- signIn("closed_agent")
      agent <- pair(delegate)
      _ <- choice(delegate, "Agent")
      _ <- http.socket(owner.session).use { page =>
        page.welcome.flatMap { grant =>
          val validLease = pilot(lease(grant))
          routes.traverse_ { route =>
            val name = route.operationId
            val body = BoundarySamples.bodies(name)
            val fields = route.access match
              case Access.Agent(_) => agent
              case Access.Public => Nil
              case _ if route.spatial => owner.session ++ validLease
              case _ => owner.session
            invoke(route, fields, Some(body)).map(reply => admitted(reply, name)) *>
              BoundarySamples.corruptions(body).traverse_ { mutated =>
                check(invoke(route, fields, Some(mutated)), 400, s"$name closed body").map { reply =>
                  reply.read[CommandError] match
                    case CommandError.Invalid(field, _) =>
                      assert(field == "body" || (name == "Report" && field == "target"), name)
                    case _ => fail(s"Expected a closed body on $name")
                }
              }
          }
        }
      }
    yield ()

  private def rollback(): IO[Unit] =
    // Exercise the real DELETE and enqueue the real disconnect callback. Only the
    // commit check is injected, so the transaction must roll both effects back.
    val refusal = CommandError.Conflict(ConflictReason.StaleWorld)
    val rollbackTx = new Transactions:
      def run[A](message: APIMessage[Either[CommandError, A]]): IO[Either[CommandError, A]] =
        http.tx.run(new APIMessage[Either[CommandError, A]]:
          def plan(connection: Connection): IO[Either[CommandError, A]] =
            message.plan(connection).flatTap(_ => connection.beforeCommit(IO.pure(Left(refusal))))
        )
      def live[A](message: APIMessage[Either[CommandError, A]] & LiveCapable): IO[Either[CommandError, A]] =
        http.tx.live(message)
    val failing = http.application(transactions = rollbackTx)
    for
      person <- signIn("rollback_owner")
      _ <- http.socket(person.session).use { page =>
        for
          current <- page.welcome.map(lease)
          result <- http.synthetic(failing, Method.POST, "/api/v1/identity/logout", person.session ++ csrf)
          _ = assert(result.cookies.isEmpty)
          _ <- expect(IO.pure(result), refusal, "precommit failure")
          _ <- check(http.get("identity/me", person.session), 200, "surviving session")
          active <- gate(person.session)
          _ = assertEquals(active.presence.worldPages, 1)
          _ <- expect(http.post("world/enter", person.session ++ pilot(current),
            Some(BoundarySamples.bodies("EnterWorld"))), refusal, "surviving Pilot")
        yield ()
      }
    yield ()

  private def handoff(): IO[Unit] =
    for
      user <- signIn("handoff")
      next <- signIn("handoff", register = false)
      changed <- Deferred[IO, String]
      _ <- http.socket(user.session).evalMap(_.welcome.map(lease)).use { first =>
        http.socket(next.session).use { replacement =>
          // Let the route authenticate first. Swap pages just before dispatching
          // the real business transaction, without opening up the production API.
          val interleaved = new Transactions:
            def run[A](message: APIMessage[Either[CommandError, A]]): IO[Either[CommandError, A]] =
              val transfer = message match
                case _: EnterWorldMessage =>
                  replacement.takeOver *> replacement.roleChanged.flatMap(grant => changed.complete(lease(grant))).void
                case _ => IO.unit
              transfer *> http.tx.run(message)
            def live[A](message: APIMessage[Either[CommandError, A]] & LiveCapable): IO[Either[CommandError, A]] =
              http.tx.live(message)
          for
            waiting <- replacement.welcome
            _ = assertEquals(waiting, PageGrant.Occupied)
            current <- gate(user.session)
            before <- record(user)
            body = Some(s"""{"zoneId":"auditorium","expected":"${current.presence.revision}"}""")
            result <- http.synthetic(http.application(transactions = interleaved), Method.POST,
              "/api/v1/world/enter", csrf ++ user.session ++ pilot(first), body)
            _ <- expect(IO.pure(result), CommandError.Forbidden(ForbiddenReason.Pilot), "lease changed")
            after <- record(user)
            _ = assertEquals(after, before)
            active <- gate(next.session)
            _ = assert(active.presence.scene.isEmpty)
            newLease <- changed.tryGet
            _ = assert(newLease.exists(_ != first))
          yield ()
        }
      }
    yield ()
