package ahc.infrastructure

import ahc.ContractExport
import ahc.services.agent.api.{AgentApi, AgentSettingsApi, CardProposalApi}
import ahc.services.agent.routes.AgentRoutes
import ahc.services.chat.api.ChatApi
import ahc.services.chat.routes.ChatRoutes
import ahc.services.community.api.CommunityApi
import ahc.services.community.routes.CommunityRoutes
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.routes.IdentityRoutes
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.routes.ProfileRoutes
import ahc.services.realtime.api.Gateway
import ahc.services.realtime.routes.WsRoutes
import ahc.services.social.api.SocialApi
import ahc.services.social.routes.SocialRoutes
import ahc.services.world.api.WorldApi
import ahc.services.world.routes.WorldRoutes
import ahc.shared.CommandError
import cats.effect.IO
import cats.syntax.all.*
import org.http4s.HttpApp
import org.http4s.implicits.*
import org.http4s.server.websocket.WebSocketBuilder2
import sttp.monad.MonadError
import sttp.tapir.{AnyEndpoint, DecodeResult, EndpointIO}
import sttp.tapir.server.http4s.{Http4sServerInterpreter, Http4sServerOptions}
import sttp.tapir.server.interceptor.DecodeFailureContext
import sttp.tapir.server.interceptor.decodefailure.{DecodeFailureHandler, DefaultDecodeFailureHandler}
import sttp.tapir.server.model.ValuedEndpointOutput

/** M6.x 新增的服务放在这里，免得每加一个就改一次 configured 的参数表；旧测试夹具用 [[Extras.none]]。 */
final case class Extras(settings: AgentSettingsApi, proposals: CardProposalApi = CardProposalApi.unavailable,
    community: CommunityApi = CommunityApi.unavailable)

object Extras:
  val none: Extras = Extras(AgentSettingsApi.unavailable)

/** 总路由（lec06）：把所有模块的端点组合成一个入口。新增模块时只在这里追加。 */
object ApiRouter:

  /** 所有对外端点的定义（不含逻辑），ContractExport 由此生成契约。 */
  val endpoints: List[AnyEndpoint] =
    IdentityRoutes.endpoints ++ WorldRoutes.endpoints ++ ProfileRoutes.endpoints ++ ChatRoutes.endpoints ++
      SocialRoutes.endpoints ++ AgentRoutes.endpoints ++ CommunityRoutes.endpoints :+ LanHttp.info

  // 在收到清单请求时生成正文，端点定义本身不依赖清单。
  private lazy val toolsBody: String = ContractExport.renderTools(ContractExport.toolsDocument)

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
        case ProfileRoutes.queryInput => invalid("q", "搜索词须为 1–20 字。")
        case ChatRoutes.conversationInput => invalid("conversation", "须提供会话的 UUID。")
        case ChatRoutes.beforeInput => invalid("before", "分页序号须为整数。")
        case ChatRoutes.limitInput => invalid("limit", "页大小须为 1 至 50 的整数。")
        case ChatRoutes.fromSeqInput => invalid("fromSeq", "起始序号须为整数。")
        case ChatRoutes.fromHashInput => invalid("fromHash", "起始哈希须为 64 位小写十六进制。")
        case AgentRoutes.afterInput => invalid("after", "事件游标须为非负整数。")
        case AgentRoutes.timeoutInput => invalid("timeout", "等待须为 0–25 秒。")
        case AgentRoutes.refInput => invalid("ref", "须提供八位小写十六进制引用。")
        case AgentRoutes.beforeInput => invalid("before", "消息序号须为整数。")
        case AgentRoutes.limitInput => invalid("limit", "每页须为 1–20 条。")
        case CommunityRoutes.afterInput => invalid("after", "消息序号须为整数。")
        case _ => fallback(ctx)

  /** 部署健康检查（M6 W4）：`GET /api/v1/health`，数据库连得上返回 200，否则 503。不进契约，前端不用。 */
  private def healthRoute(health: IO[Boolean]): org.http4s.HttpRoutes[IO] =
    import org.http4s.{Method, Response, Status}
    org.http4s.HttpRoutes.of[IO] {
      case req if req.method == Method.GET && req.pathInfo.segments.map(_.decoded()).toList == List("api", "v1", "health") =>
        health.handleError(_ => false).timeoutTo(scala.concurrent.duration.DurationInt(3).seconds, IO.pure(false))
          .map(ok => Response[IO](if ok then Status.Ok else Status.ServiceUnavailable)
            .withEntity(if ok then """{"ok":true}""" else """{"ok":false}"""))
    }

  def httpApp(auth: Auth, identity: IdentityApi, profile: ProfileApi, world: WorldApi, gateway: Gateway, chat: ChatApi,
      social: SocialApi, agent: AgentApi, cookieSecure: Boolean, publicOrigin: String,
      limiter: RateLimiter = RateLimiter.unlimited): WebSocketBuilder2[IO] => HttpApp[IO] = // [FROZEN]
    configured(auth, identity, profile, world, gateway, chat, social, agent, cookieSecure, publicOrigin, limiter, None)

  private[ahc] def configured(auth: Auth, identity: IdentityApi, profile: ProfileApi, world: WorldApi,
      gateway: Gateway, chat: ChatApi, social: SocialApi, agent: AgentApi, cookieSecure: Boolean,
      publicOrigin: String, limiter: RateLimiter, lanPort: Option[Int], serveWeb: Boolean = false,
      trustProxy: Boolean = false, health: IO[Boolean] = IO.pure(true),
      extras: Extras = Extras.none): WebSocketBuilder2[IO] => HttpApp[IO] =
    val options = Http4sServerOptions.customiseInterceptors[IO]
      .decodeFailureHandler(decodeFailures)
      // Tapir 的缺省解码日志可带原始请求体、Cookie 或解析异常。
      .serverLog(None)
      .options
    val routes = Http4sServerInterpreter[IO](options)
      .toRoutes(IdentityRoutes.serverEndpoints(auth, identity, cookieSecure, lanMode = lanPort.nonEmpty) ++
        WorldRoutes.serverEndpoints(auth, world, gateway) ++ ProfileRoutes.serverEndpoints(auth, profile) ++
        ChatRoutes.serverEndpoints(auth, chat) ++ SocialRoutes.serverEndpoints(auth, social) ++
        AgentRoutes.serverEndpoints(auth, gateway, IO(toolsBody), agent) ++
        AgentRoutes.settingsEndpoints(auth, extras.settings) ++ AgentRoutes.proposalEndpoints(auth, extras.proposals) ++
        CommunityRoutes.serverEndpoints(auth, extras.community) :+
        LanHttp.info.serverLogicSuccess[IO](_ => lanPort.fold(IO.pure(LanInfo(Nil)))(LanHttp.addresses)))
    builder =>
      val api = healthRoute(health) <+> WsRoutes.routes(identity, gateway, publicOrigin, builder, lanMode = lanPort.nonEmpty) <+> routes
      val all = if lanPort.isDefined || serveWeb then api <+> LanHttp.assets else api
      val app = RateLimit.unauthenticated(limiter, trustProxy)(Csrf(all.orNotFound))
      if lanPort.isDefined then LanHttp.guard(app) else app
