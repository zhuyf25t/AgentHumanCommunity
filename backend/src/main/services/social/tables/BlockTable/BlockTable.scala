package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.implicits.*
import doobie.{Query, Update}
import services.identity.objects.AccountId
import services.social.objects.*
import services.system.api.Connection
import services.system.objects.Timestamp

object BlockTable:
  private val blockedSql: String =
    """SELECT EXISTS (
      SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?)
                              OR (blocker_id = ? AND blocked_id = ?)
    )"""
  def blocked(connection: Connection, x: AccountId, y: AccountId): IO[Boolean] =
    connection.run(
      Query[(AccountId, AccountId, AccountId, AccountId), Boolean](blockedSql)
        .toQuery0((x, y, y, x)).unique
    )

  private val forMemberSql: String =
    """SELECT blocked_id FROM blocks WHERE blocker_id = ? ORDER BY blocked_id"""
  def forMember(connection: Connection, me: AccountId): IO[List[AccountId]] =
    connection.run(Query[AccountId, AccountId](forMemberSql).toQuery0(me).to[List])

  private val blockSql: String =
    """INSERT INTO blocks(blocker_id, blocked_id, created_at)
    VALUES (?, ?, ?) ON CONFLICT (blocker_id, blocked_id) DO NOTHING"""
  def block(connection: Connection, x: AccountId, y: AccountId, now: Timestamp): IO[Boolean] =
    connection.run(Update[(AccountId, AccountId, Timestamp)](blockSql).run((x, y, now))).map(_ == 1)

  private val unblockSql: String =
    """DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?"""
  def unblock(connection: Connection, x: AccountId, y: AccountId): IO[Boolean] =
    connection.run(Update[(AccountId, AccountId)](unblockSql).run((x, y))).map(_ == 1)
