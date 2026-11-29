package ahc.infrastructure

import ahc.services.identity.routes.IdentityRoutes
import ahc.services.world.api.WorldApi
import ahc.services.world.routes.WorldRoutes
import cats.effect.IO
import org.http4s.HttpApp
import org.http4s.implicits.*
import sttp.tapir.AnyEndpoint
import sttp.tapir.server.http4s.Http4sServerInterpreter

/** 总路由（lec06）：把所有模块的端点组合成一个入口。新增模块时只在这里追加。 */
object ApiRouter:

  /** 所有对外端点的定义（不含逻辑），ContractExport 由此生成契约。 */
  val endpoints: List[AnyEndpoint] = IdentityRoutes.endpoints ++ WorldRoutes.endpoints

  def httpApp(auth: Auth, world: WorldApi): HttpApp[IO] =
    Http4sServerInterpreter[IO]()
      .toRoutes(IdentityRoutes.serverEndpoints(auth) ++ WorldRoutes.serverEndpoints(world))
      .orNotFound
