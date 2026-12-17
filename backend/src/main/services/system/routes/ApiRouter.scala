package services.system.routes

import cats.data.Kleisli
import cats.effect.IO
import cats.syntax.all.*
import org.http4s.{Header, HttpApp, HttpRoutes, MediaType, Method, Response, Status}
import org.typelevel.ci.CIString
import org.http4s.headers.`Content-Type`
import org.http4s.implicits.*
import org.http4s.server.websocket.WebSocketBuilder2
import scala.concurrent.duration.*
import services.agent.routes.AgentRoutes
import services.agent.utils.AgentRuntime
import services.chat.objects.ConversationId
import services.chat.routes.ChatRoutes
import services.community.api.CommunityRuntime
import services.community.routes.CommunityRoutes
import services.identity.routes.IdentityRoutes
import services.profile.routes.ProfileRoutes
import services.realtime.api.RealtimeRuntime
import services.realtime.routes.WsRoutes
import services.social.api.SocialRuntime
import services.social.routes.SocialRoutes
import services.system.ContractExport
import services.system.api.{ArtRuntime, KeyedLocks, Transactions}
import services.system.objects.{AppConfig, DeploymentMode}
import services.system.utils.{AssetHttp, LanHttp, RateLimiter}
import services.world.api.WorldRuntime
import services.world.routes.WorldRoutes
import sttp.tapir.AnyEndpoint
import sttp.tapir.server.http4s.{Http4sServerInterpreter, Http4sServerOptions}

object ApiRouter:
  val apiMessages: List[ApiRoute] =
    val all = IdentityRoutes.apiMessages ++ WorldRoutes.apiMessages ++ ProfileRoutes.apiMessages ++
      ChatRoutes.apiMessages ++ SocialRoutes.apiMessages ++ AgentRoutes.apiMessages ++
      CommunityRoutes.apiMessages ++ SystemRoutes.apiMessages
    validate(all)
    all

  val endpoints: List[AnyEndpoint] = apiMessages.map(_.endpoint)

  private[system] def validate(routes: List[ApiRoute]): Unit =
    require(routes.distinctBy(_.operationId).size == routes.size, "Duplicate operationId")
    require(routes.distinctBy(r => (r.method, r.path.replaceAll("\\{[^}]+\\}", "{}"))).size == routes.size,
      "Conflicting route templates")
    routes.foreach { r =>
      require(r.endpoint.info.tags.nonEmpty && r.path.startsWith("/api/v1/"), r.operationId)
      require(!r.ipLimit || (r.access == Access.Public && r.mode == Execution.Write), r.operationId)
      require((r.mode == Execution.Wait) == (r.operationId == "Wait"), r.operationId)
      if r.mode == Execution.Wait then
        require(!r.web && r.access == Access.Agent(GatePolicy.RequireOpen), r.operationId)
      if r.spatial then
        require(r.mode == Execution.Write && r.web &&
          (r.access == Access.Human || r.access == Access.Actor(GatePolicy.RequireOpen)), r.operationId)
    }

  private def healthRoute(health: IO[Boolean]): HttpRoutes[IO] =
    HttpRoutes.of[IO] {
      case req if req.method == Method.GET &&
          req.pathInfo.segments.map(_.decoded()).toList == List("api", "v1", "health") =>
        health.handleError(_ => false).timeoutTo(3.seconds, IO.pure(false)).map { ok =>
          Response[IO](if ok then Status.Ok else Status.ServiceUnavailable)
            .withEntity(s"""{"ok":$ok}""")
            .putHeaders(`Content-Type`(MediaType.application.json))
        }
    }

  private[system] def httpApp(
    config: AppConfig, transactions: Transactions,
    limiter: RateLimiter, health: IO[Boolean]
  )(using
    world: WorldRuntime, realtime: RealtimeRuntime, social: SocialRuntime,
    agent: AgentRuntime, community: CommunityRuntime,
    art: ArtRuntime, locks: KeyedLocks[ConversationId]
  ): WebSocketBuilder2[IO] => HttpApp[IO] =
    given AppConfig = config
    given Transactions = transactions
    val auth = new Auth(transactions, limiter)
    require(ContractExport.toolsBody.nonEmpty, "Missing tool manifest")
    val options = Http4sServerOptions.customiseInterceptors[IO]
      .decodeFailureHandler(HttpErrors.decodeFailures)
      .serverLog(None)
      .options
    val noStore = Header.Raw(CIString("Cache-Control"), "no-store")
    val business = Http4sServerInterpreter[IO](options).toRoutes(apiMessages.map(_.bind(auth)))
      .map(_.putHeaders(noStore))
    builder =>
      val base = healthRoute(health) <+> WsRoutes.routes(builder) <+> business <+> AssetHttp.assets
      val lan = config.mode == DeploymentMode.LAN
      val all = if lan || config.serveWeb then base <+> AssetHttp.bundled else base
      val app = RateLimiter.beforeDecode(limiter, apiMessages, config.trustProxy && !lan)(Csrf(all.orNotFound))
      val guarded = if lan then LanHttp.guard(app) else app
      Kleisli { request =>
        IO.defer(guarded(request)).handleError(_ => Response[IO](Status.InternalServerError))
      }
