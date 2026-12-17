package services.system

import cats.effect.{ExitCode, IO}
import com.comcast.ip4s.*
import java.nio.file.Paths
import services.system.objects.{AppConfig, DeploymentMode}
import services.system.utils.LanDatabase

object LanMain extends ProcessApp:
  private val usage = "用法 java -jar ahc-lan.jar [--port 8765] [--reset] 或 --help"

  private[system] def options(args: List[String]): Either[String, (Port, Boolean)] =
    def parse(rest: List[String], port: Option[Port], reset: Boolean): Either[String, (Port, Boolean)] =
      rest match
        case Nil => Right((port.getOrElse(port"8765"), reset))
        case "--port" :: raw :: tail if port.isEmpty =>
          raw.toIntOption.filter(p => p > 0 && raw == p.toString).flatMap(Port.fromInt)
            .toRight("端口应为 1 至 65535 的整数").flatMap(p => parse(tail, Some(p), reset))
        case "--reset" :: tail if !reset => parse(tail, port, true)
        case _ => Left(usage)
    parse(args, None, false)

  def run(args: List[String]): IO[ExitCode] =
    if args == List("--help") then
      IO.println(s"$usage\n存档位于 ~/.ahc-tp-lan/pgdata。--reset 会先将原存档另名备份。\n只供本人使用时可在 -jar 前加 -Dahc.localOnly=true。").as(ExitCode.Success)
    else options(args) match
      case Left(error) => IO.println(error).as(ExitCode.Error)
      case Right((port, reset)) => serve(port, reset).as(ExitCode.Success)

  private def serve(port: Port, reset: Boolean): IO[Unit] =
    val root = Paths.get(System.getProperty("user.home"), ".ahc-tp-lan")
    val origin = s"http://localhost:${port.value}"
    val localOnly = java.lang.Boolean.getBoolean("ahc.localOnly")
    val bind = if localOnly then ipv4"127.0.0.1" else ipv4"0.0.0.0"
    val label = if localOnly then "本机" else "局域网"
    LanDatabase.resource(root, reset).flatMap { db =>
      Main.server(AppConfig(bind, port, origin, db, cookieSecure = false, assetRoot = None,
        rateUnauthPerMin = 10, mode = DeploymentMode.LAN, trustProxy = false,
        serveWeb = true, inviteRequired = false))
    }.use(_ => IO.println(s"${label}试玩已启动，请在本机打开 $origin") *> IO.never[Unit])
