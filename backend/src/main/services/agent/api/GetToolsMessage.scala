package services.agent.api

import cats.effect.IO
import services.system.ContractExport
import services.system.api.{Connection, LiveCapable, NoRequestMessage}
import services.system.objects.CommandError

/** 返回由系统从已注册端点生成且校验过的 JSON 正文，路由直接写出。 */
final case class GetToolsMessage()
    extends NoRequestMessage[Either[CommandError, String]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, String]] =
    IO(Right(ContractExport.toolsBody))
