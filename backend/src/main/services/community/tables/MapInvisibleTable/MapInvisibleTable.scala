package services.community.tables

import cats.effect.IO
import doobie.{Query0, Update}
import doobie.implicits.*
import services.identity.objects.AccountId
import services.system.api.Connection

object MapInvisibleTable:
  private val allSql: String = "SELECT account_id FROM map_invisible"

  def all(connection: Connection): IO[Set[AccountId]] =
    connection.run(Query0[AccountId](allSql).to[Set])

  private val hideSql: String =
    "INSERT INTO map_invisible (account_id) VALUES (?) ON CONFLICT (account_id) DO NOTHING"

  def hide(connection: Connection, account: AccountId): IO[Unit] =
    connection.run(Update[AccountId](hideSql).run(account)).void

  private val showSql: String = "DELETE FROM map_invisible WHERE account_id = ?"

  def show(connection: Connection, account: AccountId): IO[Unit] =
    connection.run(Update[AccountId](showSql).run(account)).void
