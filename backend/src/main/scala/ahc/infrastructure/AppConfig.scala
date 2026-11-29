package ahc.infrastructure

import cats.effect.IO
import com.comcast.ip4s.{Host, Port}

/** 配置。本地与线上的差异只在环境变量里（README §14.2）；这里是唯一读取环境变量的地方。
  * M0 只有 HTTP 相关的变量；数据库与地图路径的变量由引入它们的工单加入。
  */
final case class AppConfig(host: Host, port: Port, publicOrigin: String) // [FROZEN] 字段只增不改

object AppConfig:
  val load: IO[AppConfig] = IO.delay(sys.env).flatMap { env =>
    val parsed = for
      host <- Host.fromString(env.getOrElse("AHC_HTTP_HOST", "127.0.0.1")).toRight("AHC_HTTP_HOST 无效")
      port <- env.getOrElse("AHC_HTTP_PORT", "8080").toIntOption.flatMap(Port.fromInt).toRight("AHC_HTTP_PORT 无效")
    yield AppConfig(host, port, env.getOrElse("AHC_PUBLIC_ORIGIN", "http://localhost:5173"))
    IO.fromEither(parsed.left.map(message => IllegalArgumentException(message)))
  }
