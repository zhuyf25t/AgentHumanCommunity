package ahc.services.social.tables

import ahc.services.chat.objects.AccessMode
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.*
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.time.{OffsetDateTime, ZoneOffset}
import java.util.UUID

private[social] object SocialTables:
  private given Get[AccountId] = Get[UUID].map(AccountId.apply)
  private given Get[ConversationId] = Get[UUID].map(ConversationId.apply)
  private given Get[Timestamp] = Get[OffsetDateTime].map(t => Timestamp.fromInstant(t.toInstant))

  private def utc(at: Timestamp): OffsetDateTime = at.instant.atOffset(ZoneOffset.UTC)

  private def pair(x: AccountId, y: AccountId): Fragment =
    fr"a = LEAST(${x.value}, ${y.value}) AND b = GREATEST(${x.value}, ${y.value})"

  private def directions(x: AccountId, y: AccountId): Fragment =
    fr"""((from_id = ${x.value} AND to_id = ${y.value})
          OR (from_id = ${y.value} AND to_id = ${x.value}))"""

  private def tier(expiry: Option[Timestamp]): FriendTier =
    expiry.fold[FriendTier](FriendTier.Permanent)(FriendTier.Temporary.apply)

  def friendship(x: AccountId, y: AccountId): ConnectionIO[Option[Friendship]] =
    (fr"SELECT conversation_id, expires_at FROM friendships WHERE" ++ pair(x, y))
      .query[(ConversationId, Option[Timestamp])].option.map(_.map { (c, expiry) => Friendship(y, c, tier(expiry)) })

  def blocked(x: AccountId, y: AccountId): ConnectionIO[Boolean] =
    sql"""SELECT EXISTS (SELECT 1 FROM blocks
          WHERE (blocker_id = ${x.value} AND blocked_id = ${y.value})
             OR (blocker_id = ${y.value} AND blocked_id = ${x.value}))""".query[Boolean].unique

  def hasRoom(x: AccountId, y: AccountId): ConnectionIO[Boolean] =
    sql"""SELECT (SELECT count(*) FROM friendships WHERE tier = 'permanent' AND (a = ${x.value} OR b = ${x.value})) < 200
             AND (SELECT count(*) FROM friendships WHERE tier = 'permanent' AND (a = ${y.value} OR b = ${y.value})) < 200"""
      .query[Boolean].unique

  // This ticket handles only the two account-to-account invitation subjects.
  private def subjectName(s: InvitationSubject): String = s match
    case InvitationSubject.Acquaint => "acquaint"
    case InvitationSubject.Promote  => "promote"
    case _ => throw IllegalArgumentException("Not a friendship invitation")

  private val invitations = fr"""SELECT from_id, to_id, subject, expires_at FROM invitations
                                 WHERE subject IN ('acquaint', 'promote')"""
  private given Read[Invitation] = Read[(AccountId, AccountId, String, Timestamp)].map { (from, to, name, expiresAt) =>
    val subject = if name == "acquaint" then InvitationSubject.Acquaint else InvitationSubject.Promote
    Invitation(from, to, subject, expiresAt)
  }

  def pending(from: AccountId, to: AccountId, subject: InvitationSubject, now: Timestamp): ConnectionIO[Option[Invitation]] =
    (invitations ++ fr"AND from_id = ${from.value} AND to_id = ${to.value} AND subject = ${subjectName(subject)} AND expires_at > ${utc(now)}")
      .query[Invitation].option

  def replay(from: AccountId, key: IdempotencyKey, now: Timestamp): ConnectionIO[Option[Invitation]] =
    (invitations ++ fr"AND from_id = ${from.value} AND idempotency_key = ${key.value} AND expires_at > ${utc(now)}")
      .query[Invitation].option

  def saveInvite(inv: Invitation, key: Option[IdempotencyKey]): ConnectionIO[Unit] =
    sql"""INSERT INTO invitations (from_id, to_id, subject, expires_at, idempotency_key)
          VALUES (${inv.from.value}, ${inv.to.value}, ${subjectName(inv.subject)}, ${utc(inv.expiresAt)}, ${key.map(_.value)})
          ON CONFLICT (from_id, to_id, subject) WHERE subject IN ('acquaint','promote')
          DO UPDATE SET expires_at = EXCLUDED.expires_at, idempotency_key = EXCLUDED.idempotency_key""".update.run.void

  def close(inv: Invitation, both: Boolean): ConnectionIO[Unit] =
    val participants = if both then directions(inv.from, inv.to) else fr"from_id = ${inv.from.value} AND to_id = ${inv.to.value}"
    (fr"DELETE FROM invitations WHERE subject = ${subjectName(inv.subject)} AND" ++ participants).update.run.void

  def befriend(x: AccountId, y: AccountId, c: ConversationId, now: Timestamp, expiresAt: Timestamp): ConnectionIO[Unit] =
    sql"""INSERT INTO friendships (a, b, conversation_id, tier, expires_at, created_at)
          VALUES (LEAST(${x.value}, ${y.value}), GREATEST(${x.value}, ${y.value}), ${c.value}, 'temporary', ${utc(expiresAt)}, ${utc(now)})
          ON CONFLICT (a, b) DO UPDATE SET tier='temporary', expires_at=EXCLUDED.expires_at""".update.run.void

  def promote(x: AccountId, y: AccountId): ConnectionIO[Unit] =
    (fr"UPDATE friendships SET tier = 'permanent', expires_at = NULL WHERE" ++ pair(x, y)).update.run.void

  def remove(x: AccountId, y: AccountId): ConnectionIO[Unit] =
    (fr"DELETE FROM friendships WHERE" ++ pair(x, y)).update.run.void

  def block(x: AccountId, y: AccountId, now: Timestamp): ConnectionIO[Unit] =
    for
      _ <- sql"""INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (${x.value}, ${y.value}, ${utc(now)})
                 ON CONFLICT DO NOTHING""".update.run
      _ <- (fr"DELETE FROM invitations WHERE" ++ directions(x, y)).update.run
      _ <- remove(x, y)
    yield ()

  def unblock(x: AccountId, y: AccountId): ConnectionIO[Unit] =
    sql"DELETE FROM blocks WHERE blocker_id = ${x.value} AND blocked_id = ${y.value}".update.run.void

  def relations(me: AccountId, now: Timestamp): ConnectionIO[Relations] =
    for
      friends <- sql"""SELECT CASE WHEN a = ${me.value} THEN b ELSE a END, conversation_id, expires_at
                       FROM friendships WHERE (a = ${me.value} OR b = ${me.value}) AND (expires_at IS NULL OR expires_at > ${utc(now)})
                       ORDER BY 1""".query[(AccountId, ConversationId, Option[Timestamp])].to[List]
      invites <- (invitations ++ fr"""AND (to_id = ${me.value} OR from_id = ${me.value}) AND expires_at > ${utc(now)}
                                      ORDER BY expires_at, from_id, to_id, subject""").query[Invitation].to[List]
      blocks <- sql"SELECT blocked_id FROM blocks WHERE blocker_id = ${me.value} ORDER BY blocked_id".query[AccountId].to[List]
    yield Relations(friends.map((other, c, exp) => Friendship(other, c, tier(exp))), Nil, Nil,
      invites.filter(_.to == me), invites.filter(_.from == me), blocks)

  def allowed(me: AccountId, c: ConversationId, mode: AccessMode, now: Timestamp): ConnectionIO[Boolean] =
    val writable = mode match
      case AccessMode.Read => Fragment.empty
      case AccessMode.Write => fr"""AND (expires_at IS NULL OR expires_at > ${utc(now)})
                                   AND NOT EXISTS (SELECT 1 FROM blocks WHERE
                                     (blocker_id = f.a AND blocked_id = f.b) OR (blocker_id = f.b AND blocked_id = f.a))"""
    (fr"""SELECT EXISTS (SELECT 1 FROM friendships f WHERE conversation_id = ${c.value}
          AND (a = ${me.value} OR b = ${me.value})""" ++ writable ++ fr")").query[Boolean].unique

  def readable(me: AccountId): ConnectionIO[List[ConversationId]] =
    sql"SELECT conversation_id FROM friendships WHERE a = ${me.value} OR b = ${me.value} ORDER BY conversation_id"
      .query[ConversationId].to[List]

  def extend(c: ConversationId, author: AccountId, expiresAt: Timestamp): ConnectionIO[Unit] =
    sql"""UPDATE friendships SET expires_at = GREATEST(expires_at, ${utc(expiresAt)})
          WHERE conversation_id = ${c.value} AND tier = 'temporary' AND (a = ${author.value} OR b = ${author.value})""".update.run.void
