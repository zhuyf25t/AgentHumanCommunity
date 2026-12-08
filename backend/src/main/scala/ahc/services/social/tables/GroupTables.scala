package ahc.services.social.tables

import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.*
import ahc.shared.SharedTypes.Timestamp
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*
import java.time.{OffsetDateTime, ZoneOffset}
import java.util.UUID

private[social] object GroupTables:
  private def utc(time: Timestamp) = time.instant.atOffset(ZoneOffset.UTC)
  private val rows = fr"""SELECT g.id, g.conversation_id, g.owner_id, g.name, g.vote_deadline, g.vote_needed, g.dissolved_at IS NOT NULL,
      ARRAY(SELECT account_id FROM group_members WHERE group_id = g.id ORDER BY joined_at, join_seq)
      FROM groups g"""
  private given Read[Group] = Read[(UUID, UUID, UUID, String, Option[OffsetDateTime], Option[Int], Boolean, Array[UUID])].map {
    (id, conversation, owner, name, deadline, needed, dissolved, members) =>
      val phase = if dissolved then GroupPhase.Dissolved
        else deadline.fold[GroupPhase](GroupPhase.Active)(d => GroupPhase.Voting(Timestamp.fromInstant(d.toInstant), needed.get))
      Group(GroupId(id), ConversationId(conversation), ChannelName.parse(name).fold(e => throw IllegalStateException(e), identity),
        AccountId(owner), members.toList.map(AccountId.apply), phase)
  }

  def forMember(id: AccountId): ConnectionIO[List[Group]] =
    (rows ++ fr"""WHERE EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.account_id = ${id.value})
                  ORDER BY g.created_at, g.id""").query[Group].to[List]

  def get(id: GroupId): ConnectionIO[Group] =
    (rows ++ fr"WHERE g.id = ${id.value}").query[Group].unique

  def lock(id: GroupId): ConnectionIO[Option[Group]] =
    sql"SELECT id FROM groups WHERE id = ${id.value} FOR UPDATE".query[UUID].option.flatMap(_.traverse(_ => get(id)))

  def voting(id: CircleId): ConnectionIO[Boolean] =
    sql"SELECT EXISTS(SELECT 1 FROM groups WHERE origin_circle_id = ${id.value} AND vote_deadline IS NOT NULL)".query[Boolean].unique

  def due(now: Timestamp): ConnectionIO[List[GroupId]] =
    sql"""SELECT id FROM groups g WHERE vote_deadline IS NOT NULL AND (vote_deadline <= ${utc(now)}
          OR NOT EXISTS (SELECT 1 FROM invitations WHERE subject = 'group' AND subject_id = g.id))
          ORDER BY id""".query[UUID].to[List].map(_.map(GroupId.apply))

  def originChat(id: GroupId): ConnectionIO[ConversationId] =
    sql"""SELECT c.conversation_id FROM groups g JOIN circles c ON c.id = g.origin_circle_id
          WHERE g.id = ${id.value}""".query[UUID].unique.map(ConversationId.apply)

  def create(group: Group, circle: CircleId, deadline: Timestamp, needed: Int, now: Timestamp): ConnectionIO[Unit] =
    sql"""INSERT INTO groups(id,conversation_id,name,owner_id,origin_circle_id,created_at,vote_deadline,vote_needed)
          VALUES (${group.id.value},${group.conversation.value},${group.name.value},${group.owner.value},${circle.value},
          ${utc(now)},${utc(deadline)},$needed)""".update.run *> join(group.id, group.owner, now)

  def join(id: GroupId, account: AccountId, now: Timestamp): ConnectionIO[Unit] =
    sql"""INSERT INTO group_members(group_id,account_id,joined_at)
          VALUES (${id.value},${account.value},${utc(now)})""".update.run.void

  def leave(id: GroupId, account: AccountId): ConnectionIO[Unit] =
    sql"DELETE FROM group_members WHERE group_id = ${id.value} AND account_id = ${account.value}".update.run.void

  def owner(id: GroupId, account: AccountId): ConnectionIO[Unit] =
    sql"UPDATE groups SET owner_id = ${account.value} WHERE id = ${id.value}".update.run.void

  def activate(id: GroupId): ConnectionIO[Unit] =
    sql"UPDATE groups SET vote_deadline = NULL, vote_needed = NULL WHERE id = ${id.value}".update.run.void

  def dissolve(id: GroupId, now: Timestamp): ConnectionIO[Unit] =
    sql"UPDATE groups SET dissolved_at = ${utc(now)} WHERE id = ${id.value}".update.run.void

  def delete(group: Group): ConnectionIO[Unit] =
    sql"DELETE FROM conversations WHERE id = ${group.conversation.value}".update.run.void

  def pending(id: GroupId): ConnectionIO[List[(Invitation, Boolean)]] =
    sql"""SELECT from_id,to_id,expires_at,queued FROM invitations WHERE subject = 'group' AND subject_id = ${id.value}
          ORDER BY to_id FOR UPDATE""".query[(UUID, UUID, Option[OffsetDateTime], Boolean)].to[List].map(_.map {
      (from, to, expiry, queued) => Invitation(AccountId(from), AccountId(to), InvitationSubject.ToGroup(id),
        expiry.map(d => Timestamp.fromInstant(d.toInstant))) -> queued
    })

  def close(id: GroupId, to: AccountId): ConnectionIO[Unit] =
    sql"DELETE FROM invitations WHERE subject = 'group' AND subject_id = ${id.value} AND to_id = ${to.value}".update.run.void

  def isActiveChat(id: ConversationId): ConnectionIO[Boolean] =
    sql"""SELECT EXISTS (SELECT 1 FROM groups WHERE conversation_id = ${id.value}
          AND vote_deadline IS NULL AND dissolved_at IS NULL)""".query[Boolean].unique
