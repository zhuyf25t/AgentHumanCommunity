package services.system

import cats.effect.{ExitCode, IO}
import io.circe.{Json, JsonObject, Printer}
import io.circe.syntax.*
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.util.Locale
import services.agent.objects.AgentSettings
import services.realtime.objects.{ClientFrame, PilotLeaseId, ServerFrame, TabRole}
import services.system.objects.{ArtIndex, CommandError, ConflictReason, ForbiddenReason}
import services.system.routes.*
import services.system.utils.{ToolManifest, WireSchemas}
import services.world.objects.PortalBrief
import sttp.model.Method
import sttp.tapir.{EndpointIO, EndpointInput, EndpointTransput, Schema}

/** Offline projection of the registered Tapir endpoints. No application runtime is allocated. */
object ContractExport extends ProcessApp:
  private val httpRef = "#/components/schemas/"
  private val frameRef = "#/$defs/"
  private val webSchemaRoots = List("ArtIndex", "PortalBrief")
  private val printer = Printer.spaces2.copy(dropNullValues = false)
  private val securitySchemes = Json.obj(
    "sessionCookie" -> Json.obj("type" -> "apiKey".asJson, "in" -> "cookie".asJson, "name" -> Auth.sessionCookie.asJson),
    "agentBearer" -> Json.obj("type" -> "http".asJson, "scheme" -> "bearer".asJson)
  )

  private def security(access: Access): List[Json] =
    val session = Json.obj("sessionCookie" -> Json.arr())
    val bearer = Json.obj("agentBearer" -> Json.arr())
    access match
      case Access.Public => Nil
      case Access.Human => List(session)
      case Access.Agent(_) => List(bearer)
      case Access.Actor(_) => List(session, bearer)

  private def fields(value: EndpointTransput[?]): List[EndpointTransput[?]] = value match
    case pair: EndpointTransput.Pair[?] => fields(pair.left) ++ fields(pair.right)
    case single => List(single)

  private def parameter(name: String, in: String, required: Boolean, schema: Json): Json =
    Json.obj("name" -> name.asJson, "in" -> in.asJson, "required" -> required.asJson, "schema" -> schema)

  private def content(schema: Json): Json =
    Json.obj("application/json" -> Json.obj("schema" -> schema))

  private def operation(route: ApiRoute, schemas: WireSchemas): Json =
    val endpoint = route.endpoint
    val service = endpoint.info.tags.head
    val inputs = fields(endpoint.input)
    val outputs = fields(endpoint.output)
    val decoded = inputs.collect {
      case q: EndpointInput.Query[?] =>
        parameter(q.name, "query", !q.codec.schema.isOptional, schemas.project(q.codec.schema, service))
      case p: EndpointInput.PathCapture[?] =>
        parameter(p.name.getOrElse(throw IllegalArgumentException(route.operationId)), "path", true,
          schemas.project(p.codec.schema, service))
      case h: EndpointIO.Header[?] =>
        parameter(h.name, "header", !h.codec.schema.isOptional, schemas.project(h.codec.schema, service))
    }
    val csrf = Option.when(route.method != Method.GET)(
      parameter("X-AHC-CSRF", "header", true, Json.obj("type" -> "string".asJson, "const" -> "1".asJson))
    )
    val pilot = Option.when(route.spatial)(
      parameter("X-AHC-Pilot", "header", route.access == Access.Human,
        schemas.project(summon[Schema[PilotLeaseId]], "realtime"))
    )
    val parameters = decoded ++ csrf ++ pilot
    val body = inputs.collectFirst { case input: EndpointIO.Body[?, ?] =>
      Json.obj("required" -> true.asJson, "content" -> content(schemas.project(input.codec.schema, service)))
    }
    val result = outputs.collectFirst { case output: EndpointIO.Body[?, ?] =>
      val schema = if route.operationId == "GetTools" then
        Json.obj("type" -> "object".asJson, "description" -> "ahc-tools/1".asJson)
      else schemas.project(output.codec.schema, service)
      content(schema)
    }
    val cookie = Option.when(Set("Login", "Register", "Logout")(route.operationId))(
      Json.obj("Set-Cookie" -> Json.obj("schema" -> Json.obj("type" -> "string".asJson)))
    )
    val success = Json.obj(
      "description" -> endpoint.info.summary.getOrElse(route.operationId).asJson,
      "content" -> result.asJson,
      "headers" -> cookie.asJson
    ).dropNullValues
    val error = Json.obj(
      "description" -> "请求被拒绝".asJson,
      "content" -> content(schemas.reference("CommandError"))
    )
    val rules = security(route.access)
    Json.obj(
      "operationId" -> route.operationId.asJson, "tags" -> endpoint.info.tags.asJson,
      "summary" -> endpoint.info.summary.asJson, "description" -> endpoint.info.description.asJson,
      "x-web" -> route.web.asJson, "x-pilot" -> Option.when(route.spatial)("human").asJson,
      "security" -> Option.when(rules.nonEmpty)(rules).asJson,
      "parameters" -> Option.when(parameters.nonEmpty)(parameters).asJson,
      "requestBody" -> body.asJson,
      "responses" -> Json.obj((if result.isDefined then "200" else "204") -> success, "default" -> error)
    ).dropNullValues

  private[system] def fromRoutes(routes: List[ApiRoute]): Json =
    ApiRouter.validate(routes)
    val schemas = new WireSchemas(httpRef)
    schemas.project(summon[Schema[CommandError]], "system")
    schemas.project(summon[Schema[ArtIndex]], "system")
    schemas.project(summon[Schema[PortalBrief]], "world")
    val paths = routes.groupBy(_.path).toList.sortBy(_._1).map { case (path, items) =>
      val methods = items.sortBy(_.method.method).map { route =>
        route.method.method.toLowerCase(Locale.ROOT) -> operation(route, schemas)
      }
      path -> Json.obj(methods*)
    }
    val components = schemas.components.mapObject { defs =>
      defs.toList.foldLeft(JsonObject.empty) { case (result, (name, schema)) =>
        val full = name match
          case "AgentSettings" => schema.mapObject(_.add("default", AgentSettings.recommended.asJson))
          case "CommandError" => schema.mapObject(_.add("x-http-status", HttpErrors.statusByKind.toList.sortBy(_._1).toMap.asJson))
          case _ => schema
        result.add(name, full)
      }
    }
    Json.obj(
      "openapi" -> "3.1.0".asJson,
      "info" -> Json.obj("title" -> "AgentHumanCommunity".asJson, "version" -> "v1".asJson),
      "x-web-schema-roots" -> webSchemaRoots.asJson,
      "paths" -> Json.obj(paths*),
      "components" -> Json.obj("securitySchemes" -> securitySchemes, "schemas" -> components)
    )

  private def at(doc: Json, path: String*): Json =
    path.foldLeft(doc.hcursor: io.circe.ACursor)(_.downField(_)).focus
      .getOrElse(throw IllegalArgumentException("Missing " + path.mkString("/")))

  private def expandFrameGrants(definitions: Json): Json =
    val aliases = Set("Welcome", "RoleChanged")
    val items = definitions.asObject.toList.flatMap(_.toList).filterNot(_._1.startsWith("PageGrant"))
    val expanded = items.map { case (name, shape) =>
      if !aliases(name) then name -> shape
      else
        val common = at(shape, "properties").asObject.getOrElse(JsonObject.empty).remove("grant")
        val branches = TabRole.values.toList.map { role =>
          val tag = Json.obj("type" -> "string".asJson, "const" -> TabRole.toString(role).asJson)
          val withRole = common.add("role", tag)
          val properties = if role == TabRole.Pilot then
            withRole.add("lease", Json.obj("$ref" -> (frameRef + "PilotLeaseId").asJson))
          else withRole
          Json.obj(
            "type" -> "object".asJson, "additionalProperties" -> false.asJson,
            "properties" -> Json.fromJsonObject(properties), "required" -> properties.keys.toList.asJson
          )
        }
        name -> Json.obj("title" -> name.asJson, "x-service" -> "realtime".asJson, "oneOf" -> branches.asJson)
    }
    Json.obj(expanded*)

  private[system] lazy val openApiDocument: Json = fromRoutes(ApiRouter.apiMessages)

  private[system] lazy val frameDocument: Json =
    val schemas = new WireSchemas(frameRef)
    val client = schemas.project(summon[Schema[ClientFrame]], "realtime")
    val server = schemas.project(summon[Schema[ServerFrame]], "realtime")
    schemas.project(summon[Schema[PilotLeaseId]], "realtime")
    Json.obj(
      "$schema" -> "https://json-schema.org/draft/2020-12/schema".asJson,
      "oneOf" -> Json.arr(client, server),
      "$defs" -> expandFrameGrants(schemas.components)
    )

  private[system] lazy val toolsDocument: Json = ToolManifest.build(ApiRouter.apiMessages, openApiDocument)
  lazy val toolsBody: String = printer.print(toolsDocument) + "\n"

  private def keys(value: Json): Set[String] =
    value.asObject.getOrElse(throw IllegalArgumentException("Expected object")).keys.toSet

  private def checkReferences(document: Json, definitions: Json, prefix: String): Unit =
    val names = keys(definitions)
    def verify(ref: Json, path: String): Unit =
      val link = ref.asString.getOrElse(throw IllegalArgumentException(path))
      require(link.startsWith(prefix) && names(link.stripPrefix(prefix)), s"Dangling reference at $path ($link)")
    def visit(value: Json, path: String): Unit =
      value.asArray.foreach(_.zipWithIndex.foreach((child, i) => visit(child, s"$path/$i")))
      value.asObject.foreach(_.toList.foreach {
        case ("$ref", link) => verify(link, path)
        case ("discriminator", marker) =>
          at(marker, "mapping").asObject.foreach(_.toList.foreach((k, v) => verify(v, s"$path/$k")))
        case (name, child) => visit(child, s"$path/$name")
      })
    visit(document, "#")

  private def checkSpatial(routes: List[ApiRoute], document: Json): Unit =
    val expected = Set("EnterWorld", "LeaveWorld", "UsePortal", "MoveTo", "Teleport", "Repel")
    require(routes.filter(_.spatial).map(_.operationId).toSet == expected, "Spatial registration mismatch")
    routes.foreach { route =>
      val id = route.operationId
      val operation = at(document, "paths", route.path, route.method.method.toLowerCase(Locale.ROOT))
      require(at(operation, "operationId") == id.asJson, id)
      require(at(operation, "x-web") == route.web.asJson, s"$id x-web")
      require(operation.hcursor.get[List[Json]]("security").getOrElse(Nil) == security(route.access), s"$id security")
      val headers = operation.hcursor.get[List[Json]]("parameters").getOrElse(Nil)
        .filter(_.hcursor.get[String]("in").contains("header"))
      val lease = headers.filter(_.hcursor.get[String]("name").contains("X-AHC-Pilot"))
      val marker = operation.hcursor.downField("x-pilot").focus
      if route.spatial then
        require(lease.size == 1 && marker.contains("human".asJson), s"$id X-AHC-Pilot")
        require(at(lease.head, "required") == (route.access == Access.Human).asJson, s"$id pilot required")
        require(at(lease.head, "schema", "$ref") == (httpRef + "PilotLeaseId").asJson, s"$id pilot type")
      else require(lease.isEmpty && marker.isEmpty, s"$id unexpected pilot")
      require(headers.count(_.hcursor.get[String]("name").contains("X-AHC-CSRF")) ==
        (if route.method == Method.GET then 0 else 1), s"$id CSRF")
    }

  private def checkFrameRoles(frames: Json): Unit =
    val defs = at(frames, "$defs")
    require(!keys(defs).exists(_.startsWith("PageGrant")), "Internal PageGrant exposed")
    List("Welcome", "RoleChanged").foreach { kind =>
      val branches = at(defs, kind, "oneOf").asArray.getOrElse(Vector.empty)
      val common = if kind == "Welcome" then Set("kind", "role", "info", "gate") else Set("kind", "role")
      val roles = branches.map { branch =>
        val props = at(branch, "properties")
        val role = at(props, "role", "const").asString.getOrElse(throw IllegalArgumentException(kind))
        val expected = if role == "Pilot" then common + "lease" else common
        require(keys(props) == expected && branch.hcursor.get[Set[String]]("required").contains(expected),
          s"$kind.$role fields")
        require(at(props, "kind", "const") == kind.asJson, s"$kind kind")
        if role == "Pilot" then require(at(props, "lease", "$ref") == (frameRef + "PilotLeaseId").asJson, kind)
        role
      }
      require(roles.sorted == TabRole.values.toVector.map(TabRole.toString).sorted, s"$kind roles")
    }
    require(at(defs, "Status", "properties", "resolvedThrough", "$ref") == (frameRef + "WalkSeq").asJson)
    require(!at(defs, "Status", "required").asArray.exists(_.contains("resolvedThrough".asJson)))
    require(keys(at(defs, "ChatEventPosted", "properties")) == Set("kind", "message"), "Posted")
    require(keys(at(defs, "EventAskPosted", "properties")) == Set("kind", "ask"), "AskPosted")
    require(keys(at(defs, "EventAskClosed", "properties")) == Set("kind", "id"), "AskClosed")

  private[system] def validate(http: Json, frames: Json, tools: Json): Unit =
    val defs = at(http, "components", "schemas")
    val routes = ApiRouter.apiMessages
    require(keys(at(http, "paths")).size == routes.map(_.path).distinct.size, "Path count")
    require(at(http, "x-web-schema-roots") == webSchemaRoots.asJson)
    webSchemaRoots.foreach(name => require(keys(defs)(name), name))
    checkReferences(http, defs, httpRef)
    checkReferences(frames, at(frames, "$defs"), frameRef)
    checkReferences(tools, at(tools, "$defs"), frameRef)
    checkSpatial(routes, http)
    checkFrameRoles(frames)
    require(keys(at(defs, "CommandError", "discriminator", "mapping")) == HttpErrors.statusByKind.keySet)
    require(at(defs, "ForbiddenReason").hcursor.get[Set[String]]("enum").contains(
      ForbiddenReason.values.map(ForbiddenReason.toString).toSet), "ForbiddenReason")
    require(at(defs, "ConflictReason").hcursor.get[Set[String]]("enum").contains(
      ConflictReason.values.map(ConflictReason.toString).toSet), "ConflictReason")
    require(at(defs, "AgentActionBody", "properties", "expected", "$ref") == (httpRef + "AvatarRevision").asJson)
    require(at(defs, "ArtIndex", "properties", "release", "$ref") == (httpRef + "ReleaseId").asJson)
    require(at(defs, "PortalBrief", "required").asArray.exists(_.contains("entrance".asJson)))
    require(at(defs, "MessageSeq", "minimum") == 0.asJson)
    require(at(defs, "Message", "properties", "seq", "minimum") == 1.asJson)
    require(at(defs, "Message", "required").asArray.exists(_.contains("flags".asJson)))
    val names = tools.hcursor.get[List[Json]]("tools").fold(throw _, identity)
    require(names.size == routes.count(_.endpoint.info.tags.contains("agent-tool")), "Tool count")

  private[system] def write(outDir: Path): IO[Unit] =
    IO.blocking {
      validate(openApiDocument, frameDocument, toolsDocument)
      val toolsDir = outDir.toAbsolutePath.normalize.resolveSibling("agent-skill")
      Files.createDirectories(outDir)
      Files.createDirectories(toolsDir)
      val files = List(
        (outDir.resolve("openapi.json"), openApiDocument),
        (outDir.resolve("ws-frames.schema.json"), frameDocument),
        (toolsDir.resolve("tools.json"), toolsDocument)
      )
      files.foreach { case (path, document) =>
        Files.writeString(path, printer.print(document) + "\n", StandardCharsets.UTF_8)
      }
    }

  override def run(args: List[String]): IO[ExitCode] =
    args match
      case Nil => write(Path.of("../contract")).as(ExitCode.Success)
      case path :: Nil => write(Path.of(path)).as(ExitCode.Success)
      case _ => IO.println("Usage: services.system.ContractExport [contract-directory]").as(ExitCode.Error)
