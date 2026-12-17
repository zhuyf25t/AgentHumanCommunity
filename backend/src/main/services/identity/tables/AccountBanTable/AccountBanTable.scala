package services.identity.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import services.identity.objects.AccountId
import services.system.api.Connection

object AccountBanTable:
  private val isBannedSql: String =
    """SELECT EXISTS (
         SELECT 1 FROM account_bans
         WHERE account_id = ? AND until > statement_timestamp()
       )"""
  def isBanned(connection: Connection, id: AccountId): IO[Boolean] =
    connection.run(Query[AccountId, Boolean](isBannedSql).toQuery0(id).unique)

  private val banSql: String =
    """INSERT INTO account_bans (account_id, until, reason)
       VALUES (?, statement_timestamp() + make_interval(days => ?::integer), ?)
       ON CONFLICT (account_id) DO UPDATE
       SET until = EXCLUDED.until, reason = EXCLUDED.reason"""
  def ban(connection: Connection, id: AccountId, days: Int, reason: String): IO[Unit] =
    connection.run(Update[(AccountId, Int, String)](banSql).run((id, days, reason)))
      .flatMap(count => IO.raiseUnless(count == 1)(new IllegalStateException("Ban was not stored")))

  private val unbanSql: String = "DELETE FROM account_bans WHERE account_id = ?"
  def unban(connection: Connection, id: AccountId): IO[Boolean] =
    connection.run(Update[AccountId](unbanSql).run(id)).map(_ == 1)
