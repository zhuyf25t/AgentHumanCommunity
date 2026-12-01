package ahc

import ahc.infrastructure.{ApiRouter, Auth, ToolManifest}
import ahc.services.realtime.objects.{ClientFrame, ServerFrame}
import cats.effect.{ExitCode, IO, IOApp}
import io.circe.{Json, Printer}
import io.circe.syntax.*
import sttp.apispec.openapi.circe.*
import sttp.tapir.docs.openapi.OpenAPIDocsInterpreter
import sttp.model.Method
import sttp.tapir.Schema
import sttp.tapir.docs.apispec.schema.TapirSchemaToJsonSchema

import java.nio.file.{Files, Path, Paths}
import java.util.Locale

/** 导出契约（README §11.3）。用法：`sbt "runMain ahc.ContractExport ../contract"`。
  * 同时导出 HTTP 端点、WebSocket 帧与 Agent 工具清单。
  */
object ContractExport extends IOApp:
  private[ahc] def openApiDocument: Json =
    val document = OpenAPIDocsInterpreter().toOpenAPI(ApiRouter.endpoints, "AgentHumanCommunity API", "v1").asJson
    val cookie = "sessionCookie"
    val bearer = "agentBearer"
    val schemes = Json.obj(
      cookie -> Json.obj("type" -> "apiKey".asJson, "in" -> "cookie".asJson, "name" -> Auth.sessionCookie.asJson),
      bearer -> Json.obj("type" -> "http".asJson, "scheme" -> "bearer".asJson)
    )
    val required = Json.arr(Json.obj(cookie -> Json.arr()), Json.obj(bearer -> Json.arr()))

    // Tapir treats the two optional credential inputs as allowing anonymous requests.
    val secured = ApiRouter.endpoints.filter(e => ToolManifest.usesCredentials(e.securityInput)).foldLeft(document) { (doc, endpoint) =>
      val path = endpoint.showPathTemplate(showQueryParam = None)
      val method = endpoint.method.getOrElse(Method.GET).method.toLowerCase(Locale.ROOT)
      doc.hcursor.downField("paths").downField(path).downField(method)
        .withFocus(_.mapObject(_.add("security", required))).top
        .getOrElse(throw IllegalStateException(s"Missing OpenAPI operation: $method $path"))
    }
    secured.hcursor.downField("components").withFocus(_.mapObject(_.add("securitySchemes", schemes))).top
      .getOrElse(throw IllegalStateException("Missing OpenAPI components"))

  private def buildTools(openApi: Json): Json = ToolManifest.build(ApiRouter.endpoints, openApi)

  private[ahc] def toolsDocument: Json = buildTools(openApiDocument)

  private val toolsPrinter = Printer.spaces2.copy(dropNullValues = false)

  private[ahc] def renderTools(document: Json): String = toolsPrinter.print(document) + "\n"

  private[ahc] def frameDocument: Json =
    // 两种帧作为同一棵类型树导出，使重名分支和共享类型获得一致的引用。
    val frames = Schema.derived[(ClientFrame, ServerFrame)]
    val schema = TapirSchemaToJsonSchema(frames, markOptionsAsNullable = false)
    val definitions = schema.asJson.hcursor.downField("$defs").focus.getOrElse(
      throw IllegalStateException("WebSocket schema has no definitions"))
    Json.obj(
      "$schema" -> Json.fromString("https://json-schema.org/draft/2020-12/schema"),
      "$defs" -> definitions,
      "oneOf" -> Json.arr(
        Json.obj("$ref" -> Json.fromString("#/$defs/ClientFrame")),
        Json.obj("$ref" -> Json.fromString("#/$defs/ServerFrame"))
      )
    )

  def run(args: List[String]): IO[ExitCode] =
    val outDir: Path = Paths.get(args.headOption.getOrElse("../contract"))
    val toolsDir = outDir.toAbsolutePath.normalize().resolveSibling("agent-skill")
    val printer = Printer.spaces2.copy(dropNullValues = true)
    IO.blocking {
      val openApi = openApiDocument
      Files.createDirectories(outDir)
      Files.writeString(outDir.resolve("openapi.json"), printer.print(openApi) + "\n")
      Files.writeString(outDir.resolve("ws-frames.schema.json"), printer.print(frameDocument) + "\n")
      Files.createDirectories(toolsDir)
      Files.writeString(toolsDir.resolve("tools.json"), renderTools(buildTools(openApi)))
    }.as(ExitCode.Success)
