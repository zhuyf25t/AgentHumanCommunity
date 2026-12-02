package ahc

import ahc.infrastructure.AppConfig
import cats.effect.{ExitCode, IO, IOApp}
import com.comcast.ip4s.Port

/** The packaged launcher uses the embedded cluster even when no environment is configured. */
object LanMain extends IOApp:
  private val usage = "用法：start [--port 8765] [--reset]"

  def run(args: List[String]): IO[ExitCode] =
    if args == List("--help") then IO.println(usage).as(ExitCode.Success)
    else
      val reset = args.contains("--reset")
      val selectedPort: Either[String, Option[Port]] = args.filterNot(_ == "--reset") match
        case Nil => Right(None)
        case "--port" :: raw :: Nil =>
          raw.toIntOption.filter(_ > 0).flatMap(Port.fromInt).map(Some(_)).toRight("端口须在 1 到 65535 之间")
        case _ => Left(usage)
      selectedPort match
        case Left(error) => IO.println(error).as(ExitCode.Error)
        case Right(port) => AppConfig.loadLan.flatMap { config =>
          Main.serve(config.copy(port = port.getOrElse(config.port)), reset)
        }.as(ExitCode.Success)
