package services.agent.api

import cats.effect.IO
import services.agent.objects.{AgentSettings, StoredAgentSettings}
import services.agent.tables.AgentSettingTable
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason, Timestamp}

/** 与新增社交动作共用本人的行锁，整份替换设置，已消耗的额度独立保留。 */
final case class PutSettingsMessage(actor: Actor, settings: AgentSettings)
    extends APIMessage[Either[CommandError, StoredAgentSettings]]:
  override def plan(connection: Connection): IO[Either[CommandError, StoredAgentSettings]] =
    val account = actor.account.id
    if actor.via != ActorKind.Human then
      IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    else AccountTable.lock(connection, account).flatMap {
      case false => IO.pure(Left(CommandError.Unauthenticated))
      case true =>
        IO.realTimeInstant.flatMap(now =>
          AgentSettingTable.upsert(connection, account, settings, Timestamp.fromInstant(now))
        ).map(Right(_))
    }
