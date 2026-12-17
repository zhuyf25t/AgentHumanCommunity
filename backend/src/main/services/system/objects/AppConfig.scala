package services.system.objects

import com.comcast.ip4s.{Host, Port}
import java.net.URI
import java.nio.file.Path
import scala.util.Try

final case class AppConfig(
  host: Host, port: Port, publicOrigin: String, db: DbConfig,
  cookieSecure: Boolean, assetRoot: Option[Path], rateUnauthPerMin: Int,
  mode: DeploymentMode, trustProxy: Boolean, serveWeb: Boolean,
  inviteRequired: Boolean, walkTrace: Boolean = false
)

object AppConfig:
  /** Only LanMain may assemble a LAN config, after starting its private cluster. */
  def parse(env: Map[String, String]): Either[String, AppConfig] =
    def required(name: String): Either[String, String] =
      env.get(name).filterNot(_.isBlank).toRight(s"Missing $name")

    def flag(name: String, default: Boolean): Either[String, Boolean] =
      env.get(name).fold[Either[String, Boolean]](Right(default))(
        _.toBooleanOption.toRight(s"Invalid $name"))

    def positive(name: String, default: String): Either[String, Int] =
      env.getOrElse(name, default).toIntOption.filter(_ > 0).toRight(s"Invalid $name")

    for
      mode <- env.getOrElse("AHC_MODE", "development").toLowerCase(java.util.Locale.ROOT) match
        case "development" => Right(DeploymentMode.Development)
        case "production" => Right(DeploymentMode.Production)
        case _ => Left("Invalid AHC_MODE")
      prod = mode == DeploymentMode.Production
      host <- Host.fromString(env.getOrElse("AHC_HTTP_HOST", "127.0.0.1")).toRight("Invalid AHC_HTTP_HOST")
      n <- positive("AHC_HTTP_PORT", "8080")
      port <- Port.fromInt(n).toRight("Invalid AHC_HTTP_PORT")
      origin <- if prod then required("AHC_PUBLIC_ORIGIN")
                else Right(env.getOrElse("AHC_PUBLIC_ORIGIN", "http://localhost:5173"))
      url <- if prod then required("AHC_DB_URL")
             else Right(env.getOrElse("AHC_DB_URL", "jdbc:postgresql://127.0.0.1:5432/ahc_tp_dev"))
      user <- if prod then required("AHC_DB_USER") else Right(env.getOrElse("AHC_DB_USER", "ahc_tp_dev"))
      password <- required("AHC_DB_PASSWORD")
      secure <- flag("AHC_COOKIE_SECURE", prod)
      rate <- positive("AHC_RATE_UNAUTH_PER_MIN", "10")
      proxy <- flag("AHC_TRUST_PROXY", false)
      web <- flag("AHC_SERVE_WEB", prod)
      invite <- flag("AHC_INVITE_REQUIRED", prod)
      trace <- flag("AHC_WALK_TRACE", false)
      assets <- Try(env.get("AHC_ASSET_ROOT").map(raw => Path.of(raw))).toEither
        .left.map(_ => "Invalid AHC_ASSET_ROOT")
      config <- validate(AppConfig(host, port, origin, DbConfig(url, user, password),
        secure, assets, rate, mode, proxy, web, invite, trace))
    yield config

  private def validOrigin(raw: String): Boolean =
    Try(new URI(raw)).toOption.exists { uri =>
      (uri.getScheme == "http" || uri.getScheme == "https") &&
        Option(uri.getHost).exists(_.nonEmpty) && uri.getRawUserInfo == null &&
        !uri.getRawAuthority.endsWith(":") && uri.getRawPath == "" &&
        uri.getRawQuery == null && uri.getRawFragment == null &&
        (uri.getPort == -1 || (uri.getPort >= 1 && uri.getPort <= 65535))
    }

  private[system] def validate(config: AppConfig): Either[String, AppConfig] =
    val dev = config.mode == DeploymentMode.Development
    val prod = config.mode == DeploymentMode.Production
    val lan = config.mode == DeploymentMode.LAN
    val privateDb = config.db.url.matches("""jdbc:postgresql://127\.0\.0\.1:[1-9][0-9]{0,4}/postgres""")
    for
      _ <- Either.cond(config.port.value > 0 || dev, (), "Invalid AHC_HTTP_PORT")
      _ <- Either.cond(config.rateUnauthPerMin > 0, (), "Invalid AHC_RATE_UNAUTH_PER_MIN")
      _ <- Either.cond(validOrigin(config.publicOrigin), (), "Invalid AHC_PUBLIC_ORIGIN")
      _ <- Either.cond(!prod || config.publicOrigin.startsWith("https://"), (), "AHC_PUBLIC_ORIGIN must use HTTPS")
      _ <- Either.cond(!prod || config.cookieSecure, (), "AHC_COOKIE_SECURE must be true in production")
      _ <- Either.cond(config.db.url.startsWith("jdbc:postgresql://") &&
        config.db.url.length > "jdbc:postgresql://".length, (), "Invalid AHC_DB_URL")
      _ <- Either.cond(!config.db.user.isBlank, (), "Missing AHC_DB_USER")
      _ <- Either.cond((!prod && privateDb) || !config.db.password.isBlank, (), "Missing AHC_DB_PASSWORD")
      _ <- Either.cond(config.assetRoot.forall(_.isAbsolute), (), "AHC_ASSET_ROOT must be absolute")
      _ <- Either.cond(!lan || (!config.trustProxy && !config.cookieSecure && config.assetRoot.isEmpty &&
        config.publicOrigin == s"http://localhost:${config.port.value}" &&
        privateDb),
        (), "Invalid LAN configuration")
    yield config
