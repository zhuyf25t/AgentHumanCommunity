package services.community.tables

import cats.effect.IO
import doobie.{Query, Update}
import doobie.implicits.*
import services.identity.objects.AccountId
import services.system.api.Connection
import services.system.objects.Timestamp

object GlobalMuteTable:
  private val activeUntilSql: String =
    "SELECT until FROM global_mutes WHERE account_id = ? AND until > ?"

  def activeUntil(
      connection: Connection, account: AccountId, now: Timestamp
  ): IO[Option[Timestamp]] =
    connection.run(Query[(AccountId, Timestamp), Timestamp](activeUntilSql).option((account, now)))

  private val upsertSql: String =
    """INSERT INTO global_mutes (account_id, until, reason)
       VALUES (?, ?, ?)
       ON CONFLICT (account_id) DO UPDATE
       SET until = EXCLUDED.until, reason = EXCLUDED.reason"""

  def upsert(
      connection: Connection, account: AccountId, until: Timestamp, reason: String
  ): IO[Unit] =
    connection.run(Update[(AccountId, Timestamp, String)](upsertSql)
      .run((account, until, reason))).void

  private val removeSql: String = "DELETE FROM global_mutes WHERE account_id = ?"

  def remove(connection: Connection, account: AccountId): IO[Boolean] =
    connection.run(Update[AccountId](removeSql).run(account)).map(_ == 1)
