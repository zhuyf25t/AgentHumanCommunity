package ahc.infrastructure

import cats.effect.IO
import com.comcast.ip4s.{Host, Port}
import java.nio.file.Path

final case class DbConfig(url: String, user: String, password: String): // [FROZEN]
  override def toString: String = s"DbConfig($url, $user, ***)"

/** 配置。本地与线上的差异只在环境变量里（README §14.2）。
  *
  * 线上（M6）在 LAN 字段之外多三个开关：
  *   - `trustProxy`（`AHC_TRUST_PROXY`）：后端在 Caddy 后面时，按 IP 限流取 Caddy 写入的 `X-Forwarded-For`；
  *     只有来自回环或私有地址（同一台机器 / Docker 内网）的请求才信这个头，公网直连伪造无效。
  *   - `serveWeb`（`AHC_SERVE_WEB`）：由后端直接提供打进 jar 的前端页面与 Skill 文件（与局域网包同一份产物）。
  *   - `mapBundled`（`AHC_MAP_PATH=bundled`）：使用打进 jar 的地图，镜像里不必另放地图文件。
  *   - `inviteRequired`（`AHC_INVITE_REQUIRED`，M6.3）：注册须填邀请码；局域网包始终不需要。
  */
final case class AppConfig(host: Host, port: Port, publicOrigin: String, db: DbConfig, cookieSecure: Boolean,
    mapPath: Path, rateUnauthPerMin: Int = 10, lan: Boolean = false, trustProxy: Boolean = false,
    serveWeb: Boolean = false, mapBundled: Boolean = false, inviteRequired: Boolean = false) // [FROZEN] 字段只增不改

object AppConfig:
  val load: IO[AppConfig] = IO.delay(sys.env).flatMap(parse)
  def loadLan: IO[AppConfig] = IO.delay(sys.env.updated("AHC_LAN", "true")).flatMap(parse)

  private def flag(env: Map[String, String], name: String): Either[String, Boolean] =
    env.getOrElse(name, "false").toBooleanOption.toRight(s"$name 须为 true 或 false")

  private[ahc] def parse(env: Map[String, String]): IO[AppConfig] =
    val parsed = for
      lan <- flag(env, "AHC_LAN")
      host <- Host.fromString(env.getOrElse("AHC_HTTP_HOST", if lan then "0.0.0.0" else "127.0.0.1")).toRight("AHC_HTTP_HOST 无效")
      port <- env.getOrElse("AHC_HTTP_PORT", if lan then "8765" else "8080").toIntOption.flatMap(Port.fromInt).toRight("AHC_HTTP_PORT 无效")
      cookieSecure <- flag(env, "AHC_COOKIE_SECURE")
      rateUnauthPerMin <- env.getOrElse("AHC_RATE_UNAUTH_PER_MIN", "10").toIntOption.filter(_ > 0)
        .toRight("AHC_RATE_UNAUTH_PER_MIN 须为正整数")
      trustProxy <- flag(env, "AHC_TRUST_PROXY")
      serveWeb <- flag(env, "AHC_SERVE_WEB")
      inviteRequired <- flag(env, "AHC_INVITE_REQUIRED")
      publicOrigin = env.getOrElse("AHC_PUBLIC_ORIGIN", "http://localhost:5173")
      _ <- Either.cond(!cookieSecure || lan || publicOrigin.startsWith("https://"), (),
        "AHC_COOKIE_SECURE=true 时 AHC_PUBLIC_ORIGIN 须以 https:// 开头")
      rawMap = env.getOrElse("AHC_MAP_PATH", "../assets/map/m0-auditorium.tmj")
    yield AppConfig(host, port, publicOrigin,
      DbConfig(env.getOrElse("AHC_DB_URL", "jdbc:postgresql://127.0.0.1:5432/ahc"),
        env.getOrElse("AHC_DB_USER", "ahc"), env.getOrElse("AHC_DB_PASSWORD", "ahc-local-only")), cookieSecure && !lan,
      Path.of(if rawMap == "bundled" then "." else rawMap), rateUnauthPerMin, lan, trustProxy && !lan, serveWeb,
      rawMap == "bundled", inviteRequired && !lan)
    IO.fromEither(parsed.left.map(message => IllegalArgumentException(message)))
