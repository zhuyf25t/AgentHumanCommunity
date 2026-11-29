package ahc

import ahc.infrastructure.ApiRouter
import ahc.services.realtime.objects.{ClientFrame, ServerFrame}
import cats.effect.{ExitCode, IO, IOApp}
import io.circe.{Json, Printer}
import io.circe.syntax.*
import sttp.apispec.openapi.circe.*
import sttp.tapir.docs.openapi.OpenAPIDocsInterpreter
import sttp.tapir.Schema
import sttp.tapir.docs.apispec.schema.TapirSchemaToJsonSchema

import java.nio.file.{Files, Path, Paths}

/** 导出契约（README §11.3）。用法：`sbt "runMain ahc.ContractExport ../contract"`。
  * 同时导出 HTTP 端点和 WebSocket 帧的契约。
  */
object ContractExport extends IOApp:
  private def frameDocument: Json =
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
    val openApi      = OpenAPIDocsInterpreter().toOpenAPI(ApiRouter.endpoints, "AgentHumanCommunity API", "v1")
    val text         = Printer.spaces2.copy(dropNullValues = true).print(openApi.asJson) + "\n"
    IO.blocking {
      Files.createDirectories(outDir)
      Files.writeString(outDir.resolve("openapi.json"), text)
      Files.writeString(outDir.resolve("ws-frames.schema.json"), Printer.spaces2.copy(dropNullValues = true).print(frameDocument) + "\n")
    }.as(ExitCode.Success)
