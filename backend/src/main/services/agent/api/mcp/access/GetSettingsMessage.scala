package services.agent.api

import cats.effect.IO
import services.agent.objects.StoredAgentSettings
import services.agent.tables.AgentSettingTable
import services.identity.objects.AccountId
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** 仅由可信账号读取，未填写时保留未设置语义。 */
final case class GetSettingsMessage(account: AccountId)
    extends NoRequestMessage[Either[CommandError, StoredAgentSettings]]:
  override def plan(connection: Connection): IO[Either[CommandError, StoredAgentSettings]] =
    AgentSettingTable.find(connection, account).map(_.toRight(CommandError.NotFound("agentSettings")))
