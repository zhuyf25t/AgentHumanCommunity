package ahc.infrastructure

import ahc.services.identity.api.IdentityApi
import ahc.services.identity.routes.IdentityRoutes
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.routes.ProfileRoutes
import ahc.services.world.api.WorldApi
import ahc.services.world.routes.WorldRoutes
import ahc.shared.CommandError
import cats.effect.IO
import org.http4s.HttpApp
import org.http4s.implicits.*
import sttp.monad.MonadError
import sttp.tapir.{AnyEndpoint, DecodeResult, EndpointIO}
import sttp.tapir.server.ServerEndpoint
import sttp.tapir.server.http4s.{Http4sServerInterpreter, Http4sServerOptions}
import sttp.tapir.server.interceptor.DecodeFailureContext
import sttp.tapir.server.interceptor.decodefailure.{DecodeFailureHandler, DefaultDecodeFailureHandler}
import sttp.tapir.server.model.ValuedEndpointOutput

/** 总路由（lec06）：把所有模块的端点组合成一个入口。新增模块时只在这里追加。 */
object ApiRouter:

  /** 所有对外端点的定义（不含逻辑），ContractExport 由此生成契约。 */
  val endpoints: List[AnyEndpoint] = IdentityRoutes.endpoints ++ WorldRoutes.endpoints ++ ProfileRoutes.endpoints

  private val decodeFailures = new DecodeFailureHandler[IO]:
    private val fallback = DefaultDecodeFailureHandler[IO]

    def apply(ctx: DecodeFailureContext)(implicit monad: MonadError[IO]): IO[Option[ValuedEndpointOutput[?]]] =
      def invalid(field: String, reason: String): IO[Option[ValuedEndpointOutput[?]]] =
        IO.pure(Some(ValuedEndpointOutput(CommandError.output, CommandError.Invalid(field, reason))))

      ctx.failingInput match
        case _: EndpointIO.Body[?, ?] => invalid("body", "请检查 JSON 格式、必填字段和字段值。")
        case ProfileRoutes.accountIdInput if ctx.failure != DecodeResult.Missing =>
          invalid("accountId", "账号标识必须是 UUID。")
        case ProfileRoutes.afterInput => invalid("after", "分页游标须为合法的 handle。")
        case _ => fallback(ctx)

  def httpApp(auth: Auth, identity: IdentityApi, profile: ProfileApi, world: WorldApi, cookieSecure: Boolean): HttpApp[IO] = // [FROZEN]
    assemble(auth, identity, world, cookieSecure, ProfileRoutes.serverEndpoints(auth, profile))

  /** 007 的独立身份模块调用只装配它原有的路由。 */
  def httpApp(auth: Auth, identity: IdentityApi, world: WorldApi, cookieSecure: Boolean): HttpApp[IO] =
    assemble(auth, identity, world, cookieSecure, Nil)

  private def assemble(auth: Auth, identity: IdentityApi, world: WorldApi, cookieSecure: Boolean,
      profileRoutes: List[ServerEndpoint[Any, IO]]): HttpApp[IO] =
    val options = Http4sServerOptions.customiseInterceptors[IO]
      .decodeFailureHandler(decodeFailures)
      // Tapir 的缺省解码日志可带原始请求体、Cookie 或解析异常。
      .serverLog(None)
      .options
    val routes = Http4sServerInterpreter[IO](options)
      .toRoutes(IdentityRoutes.serverEndpoints(auth, identity, cookieSecure) ++ WorldRoutes.serverEndpoints(world) ++ profileRoutes)
    Csrf(routes.orNotFound)
