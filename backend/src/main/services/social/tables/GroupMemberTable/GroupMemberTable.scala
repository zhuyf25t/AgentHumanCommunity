package services.social.tables

import cats.effect.IO
import doobie.Update
import doobie.implicits.*
import services.identity.objects.AccountId
import services.social.objects.GroupId
import services.system.api.Connection
import services.system.objects.Timestamp

object GroupMemberTable:
  private val joinSql: String =
    """INSERT INTO group_members(group_id, account_id, joined_at)
       VALUES (?, ?, ?) ON CONFLICT (group_id, account_id) DO NOTHING"""

  def join(connection: Connection, id: GroupId, account: AccountId, now: Timestamp): IO[Boolean] =
    connection.run(Update[(GroupId, AccountId, Timestamp)](joinSql).run((id, account, now))).map(_ == 1)

  private val leaveSql: String =
    "DELETE FROM group_members WHERE group_id = ? AND account_id = ?"

  def leave(connection: Connection, id: GroupId, account: AccountId): IO[Boolean] =
    connection.run(Update[(GroupId, AccountId)](leaveSql).run((id, account))).map(_ == 1)
