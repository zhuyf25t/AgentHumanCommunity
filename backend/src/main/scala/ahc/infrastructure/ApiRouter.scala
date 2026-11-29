package ahc.infrastructure

import ahc.services.identity.api.IdentityApi
import ahc.services.identity.routes.IdentityRoutes
import ahc.services.world.api.WorldApi
import ahc.services.world.routes.WorldRoutes
import ahc.shared.CommandError
import cats.effect.IO
import org.http4s.HttpApp
import org.http4s.implicits.*
import sttp.monad.MonadError
import sttp.tapir.{AnyEndpoint, EndpointIO}
import sttp.tapir.server.http4s.{Http4sServerInterpreter, Http4sServerOptions}
import sttp.tapir.server.interceptor.DecodeFailureContext
import sttp.tapir.server.interceptor.decodefailure.{DecodeFailureHandler, DefaultDecodeFailureHandler}
import sttp.tapir.server.model.ValuedEndpointOutput

/** 总路由（lec06）：把所有模块的端点组合成一个入口。新增模块时只在这里追加。 */
object ApiRouter:

  /** 所有对外端点的定义（不含逻辑），ContractExport 由此生成契约。 */
  val endpoints: List[AnyEndpoint] = IdentityRoutes.endpoints ++ WorldRoutes.endpoints

  private val decodeFailures = new DecodeFailureHandler[IO]:
    private val fallback = DefaultDecodeFailureHandler[IO]

    def apply(ctx: DecodeFailureContext)(implicit monad: MonadError[IO]): IO[Option[ValuedEndpointOutput[?]]] =
      ctx.failingInput match
        case _: EndpointIO.Body[?, ?] =>
          // 解码异常可能含有请求体片段。只返回稳定的人类可读说明。
          val invalid = CommandError.Invalid("body", "请检查 JSON 格式、必填字段和字段值。")
          IO.pure(Some(ValuedEndpointOutput(CommandError.output, invalid)))
        case _ => fallback(ctx)

  def httpApp(auth: Auth, identity: IdentityApi, world: WorldApi, cookieSecure: Boolean): HttpApp[IO] = // [FROZEN]
    val options = Http4sServerOptions.customiseInterceptors[IO]
      .decodeFailureHandler(decodeFailures)
      // Tapir 的缺省解码日志可带原始请求体、Cookie 或解析异常。
      .serverLog(None)
      .options
    val routes = Http4sServerInterpreter[IO](options)
      .toRoutes(IdentityRoutes.serverEndpoints(auth, identity, cookieSecure) ++ WorldRoutes.serverEndpoints(world))
    Csrf(routes.orNotFound)
