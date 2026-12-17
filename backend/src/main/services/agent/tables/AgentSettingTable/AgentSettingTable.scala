package services.agent.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.Query
import io.circe.parser.decode
import io.circe.syntax.*
import services.agent.objects.{AgentSettings, StoredAgentSettings}
import services.identity.objects.AccountId
import services.system.api.Connection
import services.system.objects.Timestamp

object AgentSettingTable:
  private def decodeSettings(row: (String, Timestamp)): IO[StoredAgentSettings] =
    IO.fromEither(decode[AgentSettings](row._1)).map(StoredAgentSettings(_, row._2))

  private val findSql: String =
    "SELECT settings::text, updated_at FROM agent_settings WHERE account_id = ?"
  def find(connection: Connection, account: AccountId): IO[Option[StoredAgentSettings]] =
    connection.run(Query[AccountId, (String, Timestamp)](findSql).option(account))
      .flatMap(_.traverse(decodeSettings))

  private val upsertSql: String =
    """INSERT INTO agent_settings (account_id, settings, updated_at)
       VALUES (?, ?::jsonb, ?)
       ON CONFLICT (account_id) DO UPDATE
       SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at
       RETURNING settings::text, updated_at"""
  def upsert(
    connection: Connection, account: AccountId, settings: AgentSettings, at: Timestamp
  ): IO[StoredAgentSettings] =
    val statement = Query[(AccountId, String, Timestamp), (String, Timestamp)](upsertSql)
    connection.run(statement.unique((account, settings.asJson.noSpaces, at)))
      .flatMap(decodeSettings)

  def effective(connection: Connection, account: AccountId): IO[AgentSettings] =
    find(connection, account).map(_.fold(AgentSettings.recommended)(_.settings))
