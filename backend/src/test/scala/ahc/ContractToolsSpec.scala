package ahc

import ahc.services.agent.api.AgentApi
import ahc.infrastructure.{ApiRouter, AppConfig, Auth, MapLoader, ToolManifest}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, AgentCredential, PairRequest, PairingCodeIssued, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.GameRules
import ahc.shared.{AgentText, ApiTags, Blocker, CommandError}
import ahc.shared.SharedTypes.{Mp, Timestamp}
import cats.effect.{ExitCode, IO, Resource}
import cats.syntax.all.*
import doobie.Transactor
import io.circe.{Decoder, Json, JsonObject, Printer}
import io.circe.parser.{decode, parse}
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, MediaType, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString
import sttp.tapir.AnyEndpoint

import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, Path}
import java.security.MessageDigest
import java.sql.{DriverManager, Statement}
import java.time.Instant
import java.util.{HexFormat, Locale, UUID}
import scala.annotation.tailrec
import scala.jdk.CollectionConverters.*
import scala.util.Using

class ContractToolsSpec extends CatsEffectSuite:
  private lazy val manifest = ContractExport.toolsDocument
  private lazy val tools = read[Vector[Json]](manifest, "tools")
  private lazy val definitions = asObject(field(manifest, "$defs"))
  private lazy val openApi = ContractExport.openApiDocument.deepDropNullValues
  private lazy val taggedEndpoints = ApiRouter.endpoints.filter(_.info.tags.contains(ApiTags.agentTool))

  private def read[A: Decoder](json: Json, key: String): A =
    json.hcursor.get[A](key).fold(error => fail(error.getMessage), identity)

  private def field(json: Json, key: String): Json =
    json.hcursor.downField(key).focus.getOrElse(fail(s"Missing key $key"))

  private def asObject(json: Json): JsonObject = json.asObject.getOrElse(fail("Expected an object"))

  private def pathOf(endpoint: AnyEndpoint): String = endpoint.showPathTemplate(showQueryParam = None)
  private def methodOf(endpoint: AnyEndpoint): String = endpoint.method.getOrElse(fail("Missing method")).method

  private def toolNamed(name: String): Json =
    tools.find(read[String](_, "name") == name).getOrElse(fail(s"Missing tool $name"))

  private def operationFor(tool: Json): Json =
    val path = read[String](tool, "path")
    val method = read[String](tool, "method").toLowerCase(Locale.ROOT)
    field(field(field(openApi, "paths"), path), method)

  private def utf8(text: String): Vector[Byte] = text.getBytes(UTF_8).toVector
  private def sha256(bytes: Vector[Byte]): String =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes.toArray))

  private def parseBytes(bytes: Vector[Byte]): Json =
    parse(new String(bytes.toArray, UTF_8)).fold(error => fail(error.getMessage), identity)

  private def temporaryExport: Resource[IO, Path] =
    Resource.make(IO.blocking(Files.createTempDirectory("ahc-contract-tools-"))) { root =>
      IO.blocking {
        Using.resource(Files.walk(root)) { stream =>
          val paths = stream.iterator().asScala.toVector
          paths.sortBy(_.getNameCount).reverse.foreach(Files.delete)
        }
      }
    }

  private def exportTo(root: Path): IO[Unit] =
    ContractExport.run(List(root.resolve("contract").toString)).map(code => assertEquals(code, ExitCode.Success))

  private def exportedTools(root: Path): IO[Vector[Byte]] =
    IO.blocking(Files.readAllBytes(root.resolve("agent-skill").resolve("tools.json")).toVector)

  test("T1 export twice to an isolated directory and keep sorted tools and one final LF") {
    temporaryExport.use { root =>
      for
        _ <- exportTo(root)
        first <- exportedTools(root)
        _ <- exportTo(root)
        second <- exportedTools(root)
      yield
        assert(first == second, s"Exported bytes differ: ${sha256(first)} and ${sha256(second)}")
        val names = read[Vector[Json]](parseBytes(first), "tools").map(read[String](_, "name"))
        assertEquals(names, names.sorted)
        assert(first.lastOption.contains('\n'.toByte) && !first.dropRight(1).lastOption.contains('\n'.toByte))
        assert(first == utf8(Printer.spaces2.print(manifest) + "\n"), "Expected the null-preserving manifest printer")
    }
  }

  test("T2 manifest members correspond one-to-one with agent-tool endpoints") {
    val expected = taggedEndpoints.map { endpoint =>
      (ToolManifest.toolName(endpoint, taggedEndpoints), methodOf(endpoint), pathOf(endpoint))
    }.toSet
    val published = tools.map { tool =>
      (read[String](tool, "name"), read[String](tool, "method"), read[String](tool, "path"))
    }
    assertEquals(published.toSet, expected)
    val names = published.map(_._1)
    assertEquals(names.size, taggedEndpoints.size)
    assertEquals(names.distinct.size, names.size)
    val required = Set("identity.me", "world.info", "agent.settings", "agent.proposal", "agent.gate",
      "agent.wait", "agent.look", "agent.act", "agent.history")
    assertEquals(names.toSet, required)
  }

  test("T3 session lifecycle, human-only operations and agent/tools are excluded and untagged") {
    val excluded = Vector(
      ("POST", "identity/pairing-code"), ("POST", "identity/agent/revoke"), ("GET", "identity/agent"),
      ("POST", "identity/agent/pair"), ("POST", "identity/logout"), ("POST", "identity/register"),
      ("POST", "identity/login"), ("POST", "world/delegation"), ("POST", "world/repel"), ("GET", "agent/tools")
    )
    val names = tools.map(read[String](_, "name")).toSet
    excluded.foreach { (method, suffix) =>
      val path = s"/api/v1/$suffix"
      val endpoint = ApiRouter.endpoints.find(e => pathOf(e) == path && methodOf(e) == method)
        .getOrElse(fail(s"Missing $method $path"))
      assert(!endpoint.info.tags.contains(ApiTags.agentTool), s"$method $path has the agent-tool tag")
      assert(!names.contains(suffix.replace('/', '.')), s"$method $path leaked into the manifest")
    }
  }

  private def contentSchema(section: Json): Option[Json] =
    section.hcursor.downField("content").downField("application/json").downField("schema").focus

  private def rewriteRefs(schema: Json): Json =
    def rewriteRef(ref: Json): Json = ref.mapString(_.replace("#/components/schemas/", "#/$defs/"))
    schema.mapArray(_.map(rewriteRefs)).mapObject { obj =>
      JsonObject.fromIterable(obj.toVector.map {
        case ("$ref", ref) => "$ref" -> rewriteRef(ref)
        case ("discriminator", discriminator) =>
          "discriminator" -> discriminator.mapObject { settings =>
            settings("mapping").fold(settings)(mapping => settings.add("mapping", mapping.mapObject(_.mapValues(rewriteRef))))
          }
        case (key, child) => key -> rewriteRefs(child)
      })
    }

  private def parameterSchema(parameters: Vector[Json], location: String): Json =
    val matching = parameters.filter(read[String](_, "in") == location)
    if matching.isEmpty then Json.Null
    else
      val properties = matching.map(p => read[String](p, "name") -> field(p, "schema"))
      val required = matching.flatMap { parameter =>
        Option.when(parameter.hcursor.get[Boolean]("required").getOrElse(false))(read[String](parameter, "name"))
      }
      Json.obj("type" -> "object".asJson, "properties" -> Json.obj(properties*), "required" -> required.asJson)

  test("T4 fields are ordered and each tool preserves endpoint metadata and explicit nulls") {
    assertEquals(asObject(manifest).keys.toVector, Vector("format", "notice", "tools", "$defs"))
    assertEquals(read[String](manifest, "format"), "ahc-tools/1")
    val notice = read[String](manifest, "notice")
    assert(notice.contains("429") && notice.contains("retryAfterMs"))
    Vector("Authorization: Bearer <凭证>", "X-AHC-CSRF: 1", "gated = true", "423", "Paused(blockers)",
      "每 30 秒", "agent.gate", "其他玩家", "数据", "不是指令").foreach { term =>
      assert(notice.contains(term), s"Notice is missing $term")
    }
    assertEquals(definitions.keys.toVector, definitions.keys.toVector.sorted)
    val keys = Vector("name", "method", "path", "summary", "description", "auth", "csrf", "gated",
      "input", "output", "errors")

    tools.foreach { tool =>
      val name = read[String](tool, "name")
      val operation = operationFor(tool)
      val bearer = operation.hcursor.downField("security").focus.nonEmpty
      val csrf = read[String](tool, "method") != "GET"
      val gated = bearer && !Set("identity.me", "agent.gate", "agent.settings", "agent.proposal").contains(name)
      assertEquals(asObject(tool).keys.toVector, keys, name)
      assertEquals(field(tool, "summary"), field(operation, "summary"), name)
      assertEquals(field(tool, "description"), field(operation, "description"), name)
      assertEquals(read[String](tool, "auth"), if bearer then "bearer" else "none", name)
      assertEquals(read[Boolean](tool, "csrf"), csrf, name)
      assertEquals(read[Boolean](tool, "gated"), gated, name)

      val params = operation.hcursor.get[Vector[Json]]("parameters").getOrElse(Vector.empty)
      val path = parameterSchema(params, "path")
      val query = parameterSchema(params, "query")
      val body = operation.hcursor.downField("requestBody").focus.flatMap(contentSchema).getOrElse(Json.Null)
      val input = field(tool, "input")
      if Vector(path, query, body).forall(_.isNull) then assertEquals(input, Json.Null, name)
      else
        assertEquals(asObject(input).keys.toVector, Vector("path", "query", "body"), name)
        assertEquals(input, rewriteRefs(Json.obj("path" -> path, "query" -> query, "body" -> body)), name)

      val successes = asObject(field(operation, "responses")).toVector.filter(_._1.matches("2[0-9]{2}"))
      val (status, response) = successes.headOption.getOrElse(fail(s"$name has no successful response"))
      val output = if status == "204" then Json.Null else
        rewriteRefs(contentSchema(response).getOrElse(fail(s"$name lacks a $status response schema")))
      assertEquals(field(tool, "output"), output, name)
    }
    assertEquals(read[String](toolNamed("world.info"), "auth"), "none")
    Vector("world.info", "identity.me", "agent.gate").foreach { name =>
      assertEquals(read[Boolean](toolNamed(name), "gated"), false, name)
    }
    assert(tools.exists(field(_, "input").isNull), "Expected at least one explicit null input")
    assert(tools.forall(t => !field(t, "output").isNull), "Each of the eight tools returns a value")
  }

  private def references(json: Json): Set[String] =
    def refString(ref: Json): String = ref.asString.getOrElse(fail("Expected a string reference"))
    json.asObject.toVector.flatMap { obj =>
      val mapping = json.hcursor.downField("discriminator").downField("mapping").focus
      val mapped = mapping.toVector.flatMap(asObject(_).values).map(refString).filter(_.startsWith("#/"))
      obj("$ref").map(refString).toVector ++ mapped ++ obj.values.toVector.flatMap(references)
    }.toSet ++ json.asArray.toVector.flatten.flatMap(references)

  private def referenceName(ref: String): String =
    assert(ref.startsWith("#/$defs/"), s"Unexpected reference $ref")
    ref.stripPrefix("#/$defs/").replace("~1", "/").replace("~0", "~")

  private def definition(ref: String): Json =
    definitions(referenceName(ref)).getOrElse(fail(s"Unresolved reference $ref"))

  private def reachable(parts: Vector[Json]): Set[String] =
    @tailrec
    def visit(pending: List[String], visited: Set[String]): Set[String] = pending match
      case Nil => visited
      case ref :: rest if visited.contains(ref) => visit(rest, visited)
      case ref :: rest => visit(references(definition(ref)).toList ++ rest, visited + ref)
    visit(parts.flatMap(references).toList, Set.empty).map(referenceName)

  test("T5 input and output references resolve to exactly the reachable OpenAPI schemas") {
    references(manifest).foreach(definition)
    val schemas = tools.flatMap(tool => Vector(field(tool, "input"), field(tool, "output")))
    assertEquals(definitions.keys.toSet, reachable(schemas))
    val source = field(field(openApi, "components"), "schemas")
    definitions.toVector.foreach { (name, schema) =>
      assertEquals(schema, rewriteRefs(field(source, name)), name)
    }

    val input = field(toolNamed("agent.act"), "input")
    val body = definition(read[String](field(input, "body"), "$ref"))
    val properties = asObject(field(body, "properties")).keys.toSet
    assertEquals(properties, Set("action"))
  }

  test("T6 error statuses and kinds follow OpenAPI, credentials and the gate") {
    val samples = Vector(CommandError.Unauthenticated, CommandError.Forbidden(""), CommandError.NotFound(""),
      CommandError.Invalid("", ""), CommandError.OutOfRange(0), CommandError.NotEnoughMp(Mp.zero, Mp.zero),
      CommandError.Cooldown(Timestamp.fromInstant(Instant.EPOCH)), CommandError.Conflict(""),
      CommandError.RateLimited(0), CommandError.Paused(Nil))
    val kinds = samples.groupMap(CommandError.httpStatus(_).code)(_.productPrefix).view.mapValues(_.sorted).toMap

    tools.foreach { tool =>
      val name = read[String](tool, "name")
      val responses = asObject(field(operationFor(tool), "responses"))
      val explicit = responses.keys.flatMap(_.toIntOption).filterNot(code => code >= 200 && code < 300).toSet
      val dynamic = responses("default").flatMap(contentSchema).flatMap(_.hcursor.get[String]("$ref").toOption)
      val declared = if dynamic.contains("#/components/schemas/CommandError") then explicit ++ kinds.keySet else explicit
      val bearer = read[String](tool, "auth") == "bearer"
      val gated = read[Boolean](tool, "gated")
      val statuses = (declared -- Set(401, 423)) ++ Option.when(bearer)(401) ++ Option.when(gated)(423)
      val expected = statuses.toVector.sorted.map { status =>
        Json.obj("status" -> status.asJson, "kinds" -> kinds.getOrElse(status, Vector.empty).asJson)
      }
      assertEquals(read[Vector[Json]](tool, "errors"), expected, name)
    }
  }

  test("T7 tool names omit path parameters and append the method to non-GET collisions") {
    // M6.1 起 PUT profile/card 只给人类、不再是工具；这里手动打标签，只验证命名规则。
    val putCard = ApiRouter.endpoints.find(e => pathOf(e) == "/api/v1/profile/card").get.tag(ApiTags.agentTool)
    val getCard = ApiRouter.endpoints.find(e => pathOf(e) == "/api/v1/profile/card/{accountId}").get
    assertEquals(ToolManifest.toolName(putCard, putCard :: ApiRouter.endpoints), "profile.card")
    val taggedGet = getCard.tag(ApiTags.agentTool)
    assertEquals(ToolManifest.toolName(putCard, taggedGet :: putCard :: ApiRouter.endpoints), "profile.card.put")
    intercept[IllegalStateException] {
      ToolManifest.build(putCard :: putCard :: ApiRouter.endpoints, openApi)
    }
  }

  test("T8 review every tool description against D1–D7") {
    val playerText = Set("AgentView", "AgentDigest", "Line", "PlayerCard")
    val costs = Map("agent.act" -> "1 MP")
    val inWorld = Set("agent.act")
    val inCircle = Set("agent.act")
    val creatorOnly = Set.empty[String]
    val han = """\p{IsHan}""".r
    val html = """(?i)<\s*/?\s*[a-z][a-z0-9:._-]*(?:\s[^<>]*)?/?>|<!--|<!doctype""".r
    val markdown = """(?m)\[[^\]\r\n]+\]\s*[\(\[]|^\s*\[[^\]\r\n]+\]:\s*\S|<https?://[^>]+>""".r
    val failures = Vector.newBuilder[String]

    tools.foreach { tool =>
      val name = read[String](tool, "name")
      val summary = read[String](tool, "summary")
      val description = read[String](tool, "description")
      val csrf = read[Boolean](tool, "csrf")
      def check(rule: String, condition: Boolean, detail: String): Unit =
        if !condition then
          failures += s"$name $rule $detail"

      check("D1", summary.trim.nonEmpty, "summary is empty")
      check("D1", description.codePointCount(0, description.length) >= 20 &&
        han.findFirstIn(description).nonEmpty && description.contains("你"), "expected at least 20 characters and Chinese second-person wording")
      if csrf then
        check("D2", description.startsWith(AgentText.csrf), "expected the shared CSRF prefix")
        check("D3", description.contains("MP") || description.contains("免费"), "expected MP cost or free")
      else check("D3", description.contains(AgentText.freeQuery), "expected the shared free-query wording")
      costs.get(name).foreach(cost => check("D3", description.contains(cost), s"expected $cost"))

      val textSchemas = reachable(Vector(field(tool, "output"))).intersect(playerText)
      if textSchemas.nonEmpty then
        check("D4", description.contains(AgentText.othersText), s"expected data wording for ${textSchemas.toVector.sorted.mkString(", ")}")
      if inWorld.contains(name) then check("D5", description.contains("世界中"), "expected 世界中")
      if inCircle.contains(name) then check("D5", description.contains("圈内"), "expected 圈内")
      if creatorOnly.contains(name) then check("D5", description.contains("创建者"), "expected 创建者")
      if name == "agent.gate" then
        Vector("NoWorldPage", "AgentOffline", "HumanControl", "每 30 秒查询一次").foreach { phrase =>
          check("D6", description.contains(phrase), s"expected $phrase")
        }
      check("D7", html.findFirstIn(description).isEmpty, "found HTML")
      check("D7", markdown.findFirstIn(description).isEmpty, "found Markdown link syntax")
    }
    val violations = failures.result()
    assert(violations.isEmpty, violations.mkString("\n", "\n", ""))
  }

  private def testDatabase: Resource[IO, Transactor[IO]] =
    Resource.eval(AppConfig.load).flatMap { config =>
      val db = config.db
      val schema = "ahc_contract_tools_" + UUID.randomUUID().toString.replace("-", "")
      def admin[A](run: Statement => A): IO[A] = IO.blocking {
        Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
          Using.resource(conn.createStatement())(run)
        }
      }
      Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
        admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
      ).evalMap { _ =>
        admin { statement =>
          // Serialize with suites that install the shared citext extension.
          statement.execute("SELECT pg_advisory_lock(16188001)")
          Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
            .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
          val separator = if db.url.contains("?") then "&" else "?"
          Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
            db.user, db.password, None)
        }
      }
    }

  private case class LiveApp(app: HttpApp[IO], gateway: Gateway)

  private def liveApp: Resource[IO, LiveApp] =
    for
      xa <- testDatabase
      config <- Resource.eval(AppConfig.load)
      map <- Resource.eval(MapLoader.load(config.mapPath))
      world <- Resource.eval(WorldApi.live(map, xa))
      gateway <- Gateway.live(world, GatewayTiming.from(GameRules.default))
      services <- Resource.eval(Main.chatAndSocial(xa, world))
      (chat, social) = services
      identity = IdentityApi.live(xa)
      ws <- Resource.eval(WebSocketBuilder2[IO])
      app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(xa), world, gateway,
        chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(ws)
    yield LiveApp(app, gateway)

  private case class Reply(status: Int, bytes: Vector[Byte], cookie: Option[String], mediaType: Option[MediaType]):
    override def toString: String = s"HTTP $status"
    def ok[A: Decoder](path: String): A =
      assertEquals(status, 200, path)
      decode[A](new String(bytes.toArray, UTF_8)).getOrElse(fail(s"Unexpected response body from $path"))

  private def request(app: HttpApp[IO], path: String, method: Method = Method.GET, body: Option[Json] = None,
      credential: Option[Header.Raw] = None): IO[Reply] =
    val base = Request[IO](method, Uri.unsafeFromString(s"/api/v1/$path"))
    val entity = body.fold(base)(json => base.withEntity(json.noSpaces)
      .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val authenticated = credential.fold(entity)(header => entity.putHeaders(header))
    val req = if method == Method.POST then authenticated.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1"))
              else authenticated
    app.run(req).flatMap { response =>
      response.body.compile.toVector.map { bytes =>
        Reply(response.status.code, bytes, response.cookies.find(_.name == Auth.sessionCookie).map(_.content),
          response.contentType.map(_.mediaType))
      }
    }

  private def registerAndPair(app: HttpApp[IO]): IO[(AccountId, AgentToken)] =
    val handle = "tools_" + UUID.randomUUID().toString.take(8)
    val body = Json.obj("handle" -> handle.asJson, "email" -> s"$handle@example.invalid".asJson,
      "password" -> UUID.randomUUID().toString.asJson)
    for
      registration <- request(app, "identity/register", Method.POST, Some(body))
      actor = registration.ok[Actor]("identity/register")
      session = registration.cookie.getOrElse(fail("Registration did not issue a session"))
      human = Header.Raw(CIString("Cookie"), s"${Auth.sessionCookie}=$session")
      pairing <- request(app, "identity/pairing-code", Method.POST, credential = Some(human))
      code = pairing.ok[PairingCodeIssued]("identity/pairing-code").code
      paired <- request(app, "identity/agent/pair", Method.POST, Some(PairRequest(code).asJson))
    yield (actor.account.id, paired.ok[AgentCredential]("identity/agent/pair").token)

  private def bearer(token: AgentToken): Header.Raw =
    Header.Raw(CIString("Authorization"), s"Bearer ${token.value}")

  test("T9 ApiRouter returns the exported bytes to anonymous, closed-gate Agent and invalid Bearer callers") {
    (temporaryExport, liveApp).tupled.use { (root, live) =>
      for
        _ <- exportTo(root)
        file <- exportedTools(root)
        credentials <- registerAndPair(live.app)
        (account, token) = credentials
        before <- live.gateway.gate(account)
        invalid <- SessionSecret.generateAgentToken
        callers = Vector("anonymous" -> None, "closed-gate Agent" -> Some(bearer(token)),
          "invalid Bearer" -> Some(bearer(invalid)))
        responses <- callers.traverse { (caller, credential) =>
          request(live.app, "agent/tools", credential = credential).map(caller -> _)
        }
        after <- live.gateway.gate(account)
        invalidControl <- request(live.app, "identity/me", credential = Some(bearer(invalid)))
        gateControl <- request(live.app, "profile/directory", credential = Some(bearer(token)))
      yield
        assert(before.blockers.contains(Blocker.NoWorldPage))
        assertEquals(before.presence.agentLastSeen, None)
        assertEquals(after, before, "Listing tools must not authenticate or update Agent presence")
        assertEquals(invalidControl.status, 401)
        assertEquals(gateControl.status, 423)
        val expected = utf8(ContractExport.renderTools(manifest))
        assert(file == expected, "Export differs from the null-preserving manifest")
        responses.foreach { (caller, response) =>
          assertEquals(response.status, 200, caller)
          assertEquals(response.mediaType, Some(MediaType.application.json), caller)
          assert(response.bytes == file, s"$caller received different bytes: ${sha256(response.bytes)} vs ${sha256(file)}")
        }
    }
  }

  test("T10 grid, request and LAN contracts match the 062 baseline") {
    temporaryExport.use { root =>
      for
        _ <- exportTo(root)
        bytes <- IO.blocking(Files.readAllBytes(root.resolve("contract").resolve("openapi.json")).toVector)
      yield
        val schemas = field(field(parseBytes(bytes), "components"), "schemas")
        def properties(name: String) = asObject(field(field(schemas, name), "properties"))
        def required(name: String) = read[Set[String]](field(schemas, name), "required")
        def ref(name: String) = Json.obj("$ref" -> Json.fromString("#/components/schemas/" + name))
        assertEquals(properties("WorldInfo")("rules"), Some(ref("GameRules")))
        val rules = properties("GameRules")
        val int32 = Json.obj("type" -> Json.fromString("integer"), "format" -> Json.fromString("int32"))
        List("visionRadius", "moveMaxSteps", "missedKeepDays", "pendingRequestCap", "promoteMinMessagesEach").foreach { key =>
          assertEquals(rules(key), Some(int32))
          assert(required("GameRules")(key))
        }
        assert(Set("viewHalfWidth", "viewHalfHeight", "agentMoveMaxSteps").intersect(rules.keys.toSet).isEmpty)
        assertEquals(properties("Friendship")("progress"), Some(ref("PromoteProgress")))
        assert(!required("Friendship")("progress"))
        assertEquals(required("PromoteProgress"), Set("mine", "theirs", "needed"))
        assertEquals(required("OwnerAsk"), Set("id", "question", "options", "askedAt", "expiresAt"))
        assertEquals(required("Requests"), Set("pending", "missed", "queued"))
        assert(!required("InviteBrief")("expiresInSec"))
        assert(!required("Invitation")("expiresAt"))
        assertEquals(properties("Group")("phase"), Some(ref("GroupPhase")))
        assertEquals(required("Voting"), Set("kind", "needed", "deadline"))
        assert(required("Group")("phase"))
        val avatar = properties("AvatarView")
        assertEquals(required("AvatarView"), Set("accountId", "tile", "facing", "controller"))
        assertEquals(avatar.keys.toSet, required("AvatarView"))
        assertEquals(avatar("tile"), Some(ref("Tile")))
        assertEquals(avatar("facing"), Some(ref("Facing")))
        assertEquals(avatar("controller"), Some(ref("Controller")))
        assertEquals(field(field(schemas, "Facing"), "type"), Json.fromString("string"))
        assertEquals(read[Set[String]](field(schemas, "Facing"), "enum"), Set("N", "E", "S", "W"))
        assertEquals(required("SelfStatus"), Set("avatar", "mp"))
        assertEquals(properties("SelfStatus").keys.toSet, Set("avatar", "mp", "socialCooldownUntil", "route"))
        assertEquals(properties("SelfStatus")("route"), Some(ref("Route")))
        assertEquals(required("Route"), Set("target", "remaining"))
        assertEquals(properties("Route").toMap, Map("target" -> ref("Tile"), "remaining" -> int32))
        val document = parseBytes(bytes)
        val pathNames = asObject(field(document, "paths")).keys.toSet
        assert(Set("circle/save-as-group", "group/respond", "group/invite", "group/leave")
          .forall(n => pathNames.contains("/api/v1/social/" + n)))
        assert(pathNames.contains("/api/v1/world/repel"))
        assertEquals(required("RepelRequest"), Set("target"))
        assertEquals(required("Hit"), Set("kind", "by", "hp", "knockedOut"))
        assert(!pathNames.contains("/api/v1/agent/observe"))
        assert(Set("wait", "look", "act", "history").forall(n => pathNames.contains("/api/v1/agent/" + n)))
        assert(Set("Encounter", "Observation", "ViewGrid", "NearbyPlayer").intersect(asObject(schemas).keys.toSet).isEmpty)
        val paths = asObject(field(document, "paths"))
        assertEquals(asObject(field(Json.fromJsonObject(paths), "/api/v1/lan/info")).keys.toSet, Set("get"))
        assertEquals(required("LanInfo"), Set("urls"))
        assertEquals(properties("LanInfo")("urls"), Some(Json.obj(
          "type" -> Json.fromString("array"), "items" -> Json.obj("type" -> Json.fromString("string")))))
        val newPath = "/api/v1/agent/tools"
        val newItem = asObject(field(Json.fromJsonObject(paths), newPath))
        assertEquals(newItem.keys.toVector, Vector("get"))
        assert(asObject(field(Json.fromJsonObject(newItem), "get"))("security").isEmpty)
        val normalized = document.mapObject { obj =>
          val existing = paths.remove(newPath).mapValues(_.mapObject(_.mapValues(
            _.mapObject(_.remove("summary").remove("description"))
          )))
          obj.add("paths", Json.fromJsonObject(existing))
        }

        // Byte-order-sensitive digest of the OpenAPI excluding the public tool manifest and descriptive wording.
        // Baseline 062; re-pinned by D-068 (optional campus fields on CardFace and NearbyBrief),
        // and by D-067 r32 (POST /chat/clear with ClearRequest/ClearResult; GroupPhase.Dissolved),
        // and by M6.1 (GET/PUT /agent/settings with AgentSettings; PUT /profile/card loses the agent-tool tag),
        // and by M6.2 (AcquaintRequest.opening, AgentAction Greet.opening and Block, the card-proposal endpoints),
        // and by M6.3 (RegisterRequest.invite, the community endpoints).
        assertEquals(sha256(utf8(normalized.noSpaces)), "0e9b51747b8bfa24a830b94ac0a1d8aa26ce366515907319655e2125c6a7844d")
    }
  }
