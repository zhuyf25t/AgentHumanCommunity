package services.social.tables

import cats.effect.IO
import doobie.Update
import services.identity.objects.AccountId
import services.social.objects.CircleId
import services.system.api.Connection
import services.system.objects.Timestamp

object CircleMemberTable:
  private val addMemberSql: String =
    """INSERT INTO circle_members(circle_id, account_id, joined_at)
       VALUES (?, ?, ?) ON CONFLICT (circle_id, account_id) DO NOTHING"""
  def addMember(connection: Connection, id: CircleId, me: AccountId, now: Timestamp): IO[Boolean] =
    connection.run(Update[(CircleId, AccountId, Timestamp)](addMemberSql).run((id, me, now))).map(_ == 1)

  private val removeMemberSql: String =
    "DELETE FROM circle_members WHERE circle_id = ? AND account_id = ?"
  def removeMember(connection: Connection, id: CircleId, me: AccountId): IO[Boolean] =
    connection.run(Update[(CircleId, AccountId)](removeMemberSql).run((id, me))).map(_ == 1)
