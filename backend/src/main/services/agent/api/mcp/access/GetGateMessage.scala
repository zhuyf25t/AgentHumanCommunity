package services.agent.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError
import services.world.objects.AgentGate

/** 暂停时本人及已配对代理仍可查询当前阻断原因，清理到期状态由网关统一负责。 */
final case class GetGateMessage(account: AccountId)(using realtime: RealtimeRuntime)
    extends NoRequestMessage[Either[CommandError, AgentGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    GateMessage(account, settleOnRead = true).plan(connection)
