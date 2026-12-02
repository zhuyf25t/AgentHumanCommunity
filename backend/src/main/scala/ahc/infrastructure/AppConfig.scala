package ahc.infrastructure

import cats.effect.IO
import com.comcast.ip4s.{Host, Port}
import java.nio.file.Path

final case class DbConfig(url: String, user: String, password: String): // [FROZEN]
  override def toString: String = s"DbConfig($url, $user, ***)"

/** 配置。本地与线上的差异只在环境变量里（README §14.2）。 */
final case class AppConfig(host: Host, port: Port, publicOrigin: String, db: DbConfig, cookieSecure: Boolean,
    mapPath: Path, rateUnauthPerMin: Int = 10, lan: Boolean = false) // [FROZEN] 字段只增不改

object AppConfig:
  val load: IO[AppConfig] = IO.delay(sys.env).flatMap(parse)
  def loadLan: IO[AppConfig] = IO.delay(sys.env.updated("AHC_LAN", "true")).flatMap(parse)

  private def parse(env: Map[String, String]): IO[AppConfig] =
    val parsed = for
      lan <- env.getOrElse("AHC_LAN", "false").toBooleanOption.toRight("AHC_LAN 须为 true 或 false")
      host <- Host.fromString(env.getOrElse("AHC_HTTP_HOST", if lan then "0.0.0.0" else "127.0.0.1")).toRight("AHC_HTTP_HOST 无效")
      port <- env.getOrElse("AHC_HTTP_PORT", if lan then "8765" else "8080").toIntOption.flatMap(Port.fromInt).toRight("AHC_HTTP_PORT 无效")
      cookieSecure <- env.getOrElse("AHC_COOKIE_SECURE", "false").toBooleanOption.toRight("AHC_COOKIE_SECURE 须为 true 或 false")
      rateUnauthPerMin <- env.getOrElse("AHC_RATE_UNAUTH_PER_MIN", "10").toIntOption.filter(_ > 0)
        .toRight("AHC_RATE_UNAUTH_PER_MIN 须为正整数")
    yield AppConfig(host, port, env.getOrElse("AHC_PUBLIC_ORIGIN", "http://localhost:5173"),
      DbConfig(env.getOrElse("AHC_DB_URL", "jdbc:postgresql://127.0.0.1:5432/ahc"),
        env.getOrElse("AHC_DB_USER", "ahc"), env.getOrElse("AHC_DB_PASSWORD", "ahc-local-only")), cookieSecure && !lan,
      Path.of(env.getOrElse("AHC_MAP_PATH", "../assets/map/m0-auditorium.tmj")), rateUnauthPerMin, lan)
    IO.fromEither(parsed.left.map(message => IllegalArgumentException(message)))
