package services.system

import cats.effect.IO
import io.circe.{Decoder, Encoder, Json}
import io.circe.parser.parse
import io.circe.syntax.*
import java.nio.file.{Files, Path}
import java.util.Locale
import services.agent.objects.ActRequest
import services.identity.objects.RegisterRequest
import services.realtime.objects.{ClientFrame, ServerFrame}
import services.social.objects.RespondRequest
import services.system.objects.JsonConventions
import services.system.routes.{Access, ApiRouter, Execution, GatePolicy, HttpErrors}
import sttp.tapir.{DecodeResult, Schema}

final class ContractSpec extends munit.CatsEffectSuite:
  private lazy val http = ContractExport.openApiDocument
  private lazy val frames = ContractExport.frameDocument
  private lazy val tools = ContractExport.toolsDocument
  private lazy val defs = field(http, "components", "schemas")
  private val reference = "#/components/schemas/"
  private val safeMax = JsonConventions.maxSafeInteger
  private val base = Path.of("..").toAbsolutePath.normalize

  private def field(value: Json, path: String*): Json =
    path.foldLeft(value) { (node, key) =>
      node.asObject.flatMap(_(key)).getOrElse(fail("Missing " + path.mkString("/")))
    }

  private def list(value: Json): List[Json] = value.asArray.map(_.toList).getOrElse(fail("Expected array"))
  private def keys(value: Json): Set[String] = value.asObject.map(_.keys.toSet).getOrElse(fail("Expected object"))
  private def required(value: Json): Set[String] =
    value.hcursor.get[Set[String]]("required").fold(error => fail(error.message), identity)

  private def checkVersion(root: Path, expected: Path): Unit =
    List("contract/openapi.json", "contract/ws-frames.schema.json", "agent-skill/tools.json").foreach { file =>
      assertEquals(Files.mismatch(root.resolve(file), expected.resolve(file)), -1L, file)
    }

  private def scratch[A](use: Path => IO[A]): IO[A] =
    IO.blocking(Files.createTempDirectory("ahc-contract-")).bracket(use) { root =>
      IO.blocking {
        List("contract/openapi.json", "contract/ws-frames.schema.json", "agent-skill/tools.json",
          "contract", "agent-skill").foreach(p => Files.deleteIfExists(root.resolve(p)))
        Files.deleteIfExists(root)
        ()
      }
    }

  test("离线导出可重复，三份发布文件与注册表逐字节一致") {
    scratch { first =>
      scratch { second =>
        for
          _ <- ContractExport.write(first.resolve("contract"))
          _ <- ContractExport.write(second.resolve("contract"))
          _ <- IO.blocking(checkVersion(first, second))
          _ <- IO.blocking(checkVersion(first, base))
        yield ()
      }
    }
  }

  test("端点唯一，倒序注册不改变请求、响应和具名字段") {
    val routes = ApiRouter.apiMessages
    assertEquals(routes.size, 64)
    assertEquals(routes.map(_.path).distinct.size, 62)
    assertEquals(routes.count(_.web), 57)
    assertEquals(routes.count(_.spatial), 6)
    assertEquals(routes.filter(_.ipLimit).map(_.operationId).toSet, Set("Register", "Login", "PairAgent"))
    assertEquals(routes.filterNot(_.web).map(_.operationId).toSet,
      Set("PairAgent", "GetTools", "Wait", "Look", "Act", "GetAgentHistory", "GetOwnCardByAgent"))
    assertEquals(routes.filter(_.mode == Execution.Wait).map(_.operationId), List("Wait"))
    assertEquals(routes.find(_.operationId == "Wait").map(_.access), Some(Access.Agent(GatePolicy.RequireOpen)))
    intercept[IllegalArgumentException](ApiRouter.validate(routes :+ routes.head))
    assert(!routes.exists(_.operationId == "PostSystem"))
    assertEquals(ContractExport.fromRoutes(routes.reverse), http)
    routes.foreach { route =>
      val method = route.method.method.toLowerCase(Locale.ROOT)
      val op = field(http, "paths", route.path, method)
      assertEquals(field(op, "operationId"), route.operationId.asJson)
      assertEquals(field(op, "x-web"), route.web.asJson)
      val permissions = op.hcursor.get[List[Json]]("security").getOrElse(Nil).map(keys)
      val allowed = route.access match
        case Access.Public => List.empty[Set[String]]
        case Access.Human => List(Set("sessionCookie"))
        case Access.Agent(_) => List(Set("agentBearer"))
        case Access.Actor(_) => List(Set("sessionCookie"), Set("agentBearer"))
      assertEquals(permissions, allowed, route.operationId)
    }
    val login = field(http, "paths", "/api/v1/identity/login", "post", "responses", "200")
    assertEquals(field(login, "content", "application/json", "schema", "$ref"), (reference + "Actor").asJson)
    assert(keys(field(login, "headers"))("Set-Cookie"))
    assert(!keys(defs)("SessionToken"))
    assertEquals(field(defs, "CommandError", "x-http-status"), HttpErrors.statusByKind.asJson)
  }

  test("缺少额外入口、主控标记、消息必填字段或失效引用时阻止导出") {
    val badDocs = List(
      http.mapObject(_.remove("x-web-schema-roots")),
      http.hcursor.downField("paths").downField("/api/v1/world/enter").downField("post")
        .withFocus(_.mapObject(_.remove("x-pilot"))).top.getOrElse(fail("enter")),
      http.hcursor.downField("components").downField("schemas").downField("Message").downField("required")
        .withFocus(_.mapArray(_.filterNot(_ == "flags".asJson))).top.getOrElse(fail("Message.flags")),
      http.deepMerge(Json.obj("unknown" -> Json.obj("$ref" -> (reference + "Missing").asJson)))
    )
    badDocs.foreach(bad => intercept[IllegalArgumentException](ContractExport.validate(bad, frames, tools)))
  }

  test("网页与 Agent 的历史页各自保留上限，进度与已发布消息下界不同") {
    List("chat" -> 50, "agent" -> 20).foreach { case (service, bound) =>
      val history = field(http, "paths", s"/api/v1/$service/history", "get")
      val params = list(field(history, "parameters"))
      val limit = params.find(p => field(p, "name") == "limit".asJson).getOrElse(fail("limit"))
      assertEquals(field(limit, "schema", "minimum"), 1.asJson)
      assertEquals(field(limit, "schema", "maximum"), bound.asJson)
      assertEquals(field(history, "responses", "200", "content", "application/json", "schema", "maxItems"),
        bound.asJson)
    }
    assertEquals(field(defs, "MessageSeq", "minimum"), 0.asJson)
    val shapes = list(field(defs, "Line", "oneOf")) ++
      List(field(defs, "Message"), field(frames, "$defs", "Message"))
    shapes.foreach { message =>
      val seq = field(message, "properties", "seq")
      assertEquals(field(seq, "minimum"), 1.asJson)
      assertEquals(field(seq, "maximum"), safeMax.asJson)
      assertEquals(field(seq, "x-brand"), "MessageSeq".asJson)
      assertEquals(field(seq, "x-service"), "chat".asJson)
      assert(required(message)("flags"))
    }
  }

  test("五个 FieldChange 的 before 与 after 保留具体类型、数组边界和可省略性") {
    val card = field(http, "paths", "/api/v1/profile/card", "put", "requestBody", "content",
      "application/json", "schema", "$ref")
    assertEquals(card, (reference + "CardFaceChange").asJson)
    val changes = field(defs, "CardPatch", "properties")
    val names = List("displayName", "bio", "tags", "about").map { name =>
      val ref = field(changes, name, "$ref").asString.getOrElse(fail(name)).stripPrefix(reference)
      val change = field(defs, ref)
      val prop = field(change, "properties")
      assertEquals(keys(prop), Set("before", "after"))
      assertEquals(field(prop, "before"), field(prop, "after"))
      assertEquals(required(change), if name == "about" then Set.empty[String] else Set("before", "after"))
      if name == "tags" then
        assertEquals(field(prop, "before", "maxItems"), 8.asJson)
        assertEquals(field(prop, "before", "items", "$ref"), (reference + "InterestTag").asJson)
      else
        val expected = Map("displayName" -> "DisplayName", "bio" -> "CardBio", "about" -> "CardAbout")(name)
        assertEquals(field(prop, "before", "$ref"), (reference + expected).asJson)
      ref
    }
    assertEquals(("CardFaceChange" :: names).distinct.size, 5)
  }

  test("工具按身份和闸门投影，保留 null、动作正文与错误引用") {
    val published = list(field(tools, "tools"))
    assertEquals(published.size, 15)
    assertEquals(published.count(t => field(t, "gated") == Json.True), 9)
    assertEquals(published.count(t => field(t, "csrf") == Json.True), 6)
    assertEquals(published.count(t => field(t, "method") == "POST".asJson), 5)
    assertEquals(published.count(t => field(t, "method") == "PUT".asJson), 1)
    val tool = published.find(t => field(t, "name") == "world.info".asJson).getOrElse(fail("world.info"))
    assertEquals(field(tool, "input"), Json.Null)
    val components = field(tools, "$defs")
    assert(!keys(components)("PilotLeaseId"))
    assert(!keys(components)("ArtIndex"))
    assertEquals(field(components, "AgentActionBody", "properties", "expected", "$ref"), "#/$defs/AvatarRevision".asJson)
    assert(required(field(components, "AgentActionBody"))("expected"))
    val options = field(components, "AgentActionAsk", "properties", "options")
    assertEquals(field(options, "minItems"), 2.asJson)
    assertEquals(field(options, "maxItems"), 4.asJson)
    assertEquals(field(options, "items", "maxLength"), 20.asJson)
    assertEquals(parse(ContractExport.toolsBody).toOption, Some(tools))
  }

  private def accepted[A: Decoder: Encoder: Schema](raw: String): Boolean =
    val tapir = JsonConventions.jsonBody[A].codec.decode(raw) match
      case DecodeResult.Value(_) => true
      case _ => false
    assertEquals(tapir, JsonConventions.decodeStrict[A](raw).isRight)
    tapir

  test("解析器区分缺键、显式 null、重复键、嵌套身份声明和请求类型") {
    val register = """{"email":"join@example.org","password":"example-123","handle":"guest"}"""
    val invitation = register.dropRight(1) + ""","invite":"join-123"}"""
    assert(accepted[RegisterRequest](register))
    assert(!accepted[RegisterRequest](invitation))
    assert(!accepted[RegisterRequest](register.dropRight(1) + ""","invite":null}"""))
    assert(!accepted[RegisterRequest](register.dropRight(1) + ""","handle":"guest"}"""))
    val encoded = JsonConventions.decodeStrict[RegisterRequest](register).fold(throw _, _.asJson)
    assertEquals(field(encoded, "password"), "".asJson)
    assertEquals(encoded.asObject.map(_.keys.toSet), Some(Set("email", "handle", "password")))
    val rev = "a21dd2b92f2b45bd90760c7493d14d80"
    val action = s"""{"action":{"kind":"Body","mode":{"kind":"Idle"},"expected":"$rev"}}"""
    assert(accepted[ActRequest](action))
    assert(!accepted[ActRequest](action.replace(""""Idle"""", """"Idle","actor":"fake"""")))
    assert(!accepted[ActRequest](action.replace(""""Body"""", """"Body","kind":"Body"""")))
    assert(!accepted[ActRequest](action.replace(s""","expected":"$rev"""", "")))
    val response = """{"from":"11111111-1111-1111-1111-111111111111","subject":{"kind":"Acquaint"},"accept":true}"""
    assert(accepted[RespondRequest](response))
    assert(!accepted[RespondRequest](response.replace("Acquaint", "ToCircle")))
  }

  /** Independent check of the JSON Schema vocabulary used by the fixed frame fixtures. */
  private def matches(schema: Json, value: Json): Boolean =
    val cursor = schema.hcursor
    def keyword(name: String): Option[Json] = cursor.downField(name).focus
    def within(actual: BigDecimal, low: String, high: String): Boolean =
      keyword(low).forall(_.asNumber.flatMap(_.toBigDecimal).exists(_ <= actual)) &&
        keyword(high).forall(_.asNumber.flatMap(_.toBigDecimal).exists(_ >= actual))
    def validType(dataType: String): Boolean = dataType match
      case "string" => value.asString.exists { raw =>
        within(BigDecimal(raw.codePointCount(0, raw.length)), "minLength", "maxLength") &&
          keyword("pattern").forall(_.asString.exists(pattern => pattern.r.findFirstIn(raw).isDefined))
      }
      case "number" | "integer" => value.asNumber.flatMap(_.toBigDecimal).exists { number =>
        (dataType != "integer" || number.isWhole) && within(number, "minimum", "maximum")
      }
      case "boolean" => value.isBoolean
      case "object" => value.asObject.exists { obj =>
        val props = field(schema, "properties")
        required(schema).subsetOf(obj.keys.toSet) &&
          keyword("additionalProperties").contains(Json.False) &&
          obj.toList.forall { case (name, item) =>
            props.asObject.flatMap(_(name)).exists(child => matches(child, item))
          }
      }
      case "array" => value.asArray.exists { items =>
        within(BigDecimal(items.size), "minItems", "maxItems") &&
          items.forall(item => matches(field(schema, "items"), item))
      }
      case unsupported => fail("Unknown JSON type " + unsupported)
    keyword("$ref").forall { raw =>
      val key = raw.asString.getOrElse(fail("Invalid frame reference")).stripPrefix("#/$defs/")
      matches(field(frames, "$defs", key), value)
    } && keyword("oneOf").forall(choices => list(choices).count(matches(_, value)) == 1) &&
      keyword("const").forall(_ == value) && keyword("enum").forall(values => list(values).contains(value)) &&
      keyword("type").forall(kind => kind.asString.exists(validType))

  test("角色和实时帧按方向往返，拒绝混入的字段、序号和凭证") {
    IO.blocking {
      val vectors = parse(Files.readString(base.resolve("contract/test-vectors/ws-frames.json"))).fold(throw _, identity)
      list(field(vectors, "client")).foreach { sample =>
        assert(matches(frames, sample) && matches(field(frames, "$defs", "ClientFrame"), sample), sample.noSpaces)
        val frame = JsonConventions.decodeStrict[ClientFrame](sample.noSpaces).fold(throw _, identity)
        assertEquals(frame.asJson, sample)
        assert(sample.as[ServerFrame].isLeft)
      }
      list(field(vectors, "server")).foreach { sample =>
        assert(matches(frames, sample) && matches(field(frames, "$defs", "ServerFrame"), sample), sample.noSpaces)
        val frame = JsonConventions.decodeStrict[ServerFrame](sample.noSpaces).fold(throw _, identity)
        assertEquals(frame.asJson, sample)
        assert(sample.as[ClientFrame].isLeft)
      }
      list(field(vectors, "invalid")).foreach { sample =>
        assert(!matches(frames, sample), sample.noSpaces)
        assert(sample.as[ServerFrame].isLeft && sample.as[ClientFrame].isLeft, sample.noSpaces)
      }
      val walk = field(frames, "$defs", "WalkSeq")
      assertEquals(field(walk, "minimum"), 1.asJson)
      assertEquals(field(walk, "maximum"), safeMax.asJson)
      val status = list(field(vectors, "server")).find(sample => field(sample, "kind") == "Status".asJson)
        .getOrElse(fail("Status"))
      List(Json.Null, "7".asJson, 0.asJson, (-1).asJson, 1.5.asJson, (safeMax + 1L).asJson).foreach { bad =>
        assert(status.mapObject(_.add("resolvedThrough", bad)).as[ServerFrame].isLeft)
      }
      assert(status.mapObject(_.add("resolvedThrough", safeMax.asJson)).as[ServerFrame].isRight)
    }
  }
