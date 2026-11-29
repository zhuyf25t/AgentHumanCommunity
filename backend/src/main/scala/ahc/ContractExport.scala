package ahc

import ahc.infrastructure.ApiRouter
import cats.effect.{ExitCode, IO, IOApp}
import io.circe.Printer
import io.circe.syntax.*
import sttp.apispec.openapi.circe.*
import sttp.tapir.docs.openapi.OpenAPIDocsInterpreter

import java.nio.file.{Files, Path, Paths}

/** 导出契约（README §11.3）。用法：`sbt "runMain ahc.ContractExport ../contract"`。
  * M0 只导出 openapi.json；ws-frames.schema.json 与 agent-skill/tools.json 由引入它们的工单加入。
  */
object ContractExport extends IOApp:
  def run(args: List[String]): IO[ExitCode] =
    val outDir: Path = Paths.get(args.headOption.getOrElse("../contract"))
    val openApi      = OpenAPIDocsInterpreter().toOpenAPI(ApiRouter.endpoints, "AgentHumanCommunity API", "v1")
    val text         = Printer.spaces2.copy(dropNullValues = true).print(openApi.asJson) + "\n"
    IO.blocking {
      Files.createDirectories(outDir)
      Files.writeString(outDir.resolve("openapi.json"), text)
    }.as(ExitCode.Success)
