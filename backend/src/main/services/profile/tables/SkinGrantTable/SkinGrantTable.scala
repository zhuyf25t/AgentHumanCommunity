package services.profile.tables

import cats.effect.IO
import doobie.{Query, Update}
import services.identity.objects.AccountId
import services.profile.objects.SkinId
import services.system.api.Connection

object SkinGrantTable:
  private val grantedSql: String =
    "SELECT skin_id FROM skin_grants WHERE account_id = ?"
  def granted(connection: Connection, account: AccountId): IO[Set[SkinId]] =
    connection.run(Query[AccountId, SkinId](grantedSql).to[List](account)).map(_.toSet)

  private val grantSql: String =
    """INSERT INTO skin_grants (account_id, skin_id)
       VALUES (?, ?) ON CONFLICT (account_id, skin_id) DO NOTHING"""
  def grant(connection: Connection, account: AccountId, skinId: SkinId): IO[Boolean] =
    connection.run(Update[(AccountId, SkinId)](grantSql).run((account, skinId))).map(_ == 1)

  private val revokeSql: String =
    "DELETE FROM skin_grants WHERE account_id = ? AND skin_id = ?"
  def revoke(connection: Connection, account: AccountId, skinId: SkinId): IO[Boolean] =
    connection.run(Update[(AccountId, SkinId)](revokeSql).run((account, skinId))).map(_ == 1)
