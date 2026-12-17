package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.implicits.*
import doobie.{Query, Update}
import services.chat.objects.{AccessMode, ConversationId}
import services.identity.objects.AccountId
import services.social.objects.*
import services.system.api.Connection
import services.system.objects.Timestamp

object FriendshipTable:
  private def decodeFriend(other: AccountId, conversation: ConversationId,
      tier: String, expiry: Option[Timestamp]): Either[String, Friendship] =
    (tier, expiry) match
      case ("temporary", Some(until)) =>
        Right(Friendship(other, conversation, FriendTier.Temporary(until), None))
      case ("permanent", None) =>
        Right(Friendship(other, conversation, FriendTier.Permanent, None))
      case _ => Left("Invalid friendship tier and expiry")

  private val findSql: String =
    """SELECT conversation_id, tier, expires_at FROM friendships
    WHERE a = LEAST(?::uuid, ?::uuid) AND b = GREATEST(?::uuid, ?::uuid)"""
  def find(connection: Connection, me: AccountId, other: AccountId): IO[Option[Friendship]] =
    connection.run(
      Query[(AccountId, AccountId, AccountId, AccountId),
        (ConversationId, String, Option[Timestamp])](findSql)
        .toQuery0((me, other, me, other)).option
    )
      .flatMap(_.traverse { case (chat, tier, until) =>
        IO.fromEither(decodeFriend(other, chat, tier, until).leftMap(new IllegalStateException(_)))
      })

  private val forMemberSql: String =
    """SELECT CASE WHEN a = ? THEN b ELSE a END AS other_id, conversation_id, tier, expires_at
    FROM friendships WHERE (a = ? OR b = ?) AND (expires_at IS NULL OR expires_at > ?)
    ORDER BY other_id"""
  def forMember(connection: Connection, me: AccountId, now: Timestamp): IO[List[Friendship]] =
    connection.run(
      Query[(AccountId, AccountId, AccountId, Timestamp),
        (AccountId, ConversationId, String, Option[Timestamp])](forMemberSql)
        .toQuery0((me, me, me, now)).to[List]
    )
      .flatMap(_.traverse { case (other, chat, tier, until) =>
        IO.fromEither(decodeFriend(other, chat, tier, until).leftMap(new IllegalStateException(_)))
      })

  private val hasRoomSql: String =
    """SELECT (SELECT count(*) FROM friendships WHERE tier = 'permanent' AND (a = ? OR b = ?)) < ?
       AND (SELECT count(*) FROM friendships WHERE tier = 'permanent' AND (a = ? OR b = ?)) < ?"""
  def hasRoom(connection: Connection, x: AccountId, y: AccountId, limit: Int): IO[Boolean] =
    connection.run(
      Query[(AccountId, AccountId, Int, AccountId, AccountId, Int), Boolean](hasRoomSql)
        .toQuery0((x, x, limit, y, y, limit)).unique
    )

  private val lockByConversationSql: String =
    """SELECT conversation_id FROM friendships WHERE conversation_id = ? FOR UPDATE"""
  def lockByConversation(connection: Connection, conversation: ConversationId): IO[Boolean] =
    connection.run(
      Query[ConversationId, ConversationId](lockByConversationSql)
        .toQuery0(conversation).option
    ).map(_.isDefined)

  private val allowedSql: String =
    """SELECT EXISTS (
      SELECT 1 FROM friendships f WHERE f.conversation_id = ? AND (f.a = ? OR f.b = ?)
        AND (NOT ?::boolean OR (
          (f.expires_at IS NULL OR f.expires_at > ?)
          AND NOT EXISTS (
            SELECT 1 FROM blocks k WHERE (k.blocker_id, k.blocked_id) IN ((f.a, f.b), (f.b, f.a))
          )
        ))
    )"""
  def allowed(
    connection: Connection,
    me: AccountId,
    conversation: ConversationId,
    mode: AccessMode,
    now: Timestamp
  ): IO[Boolean] =
    connection.run(
      Query[(ConversationId, AccountId, AccountId, Boolean, Timestamp), Boolean](allowedSql)
        .toQuery0((conversation, me, me, mode == AccessMode.Write, now)).unique
    )

  private val readableSql: String =
    """SELECT conversation_id FROM friendships WHERE a = ? OR b = ? ORDER BY conversation_id"""
  def readable(connection: Connection, me: AccountId): IO[List[ConversationId]] =
    connection.run(Query[(AccountId, AccountId), ConversationId](readableSql).toQuery0((me, me)).to[List])

  private val audienceSql: String =
    """SELECT unnest(ARRAY[a,b]) AS member FROM friendships WHERE conversation_id = ? ORDER BY member"""
  def audience(connection: Connection, conversation: ConversationId): IO[List[AccountId]] =
    connection.run(Query[ConversationId, AccountId](audienceSql).toQuery0(conversation).to[List])

  private val befriendSql: String =
    """INSERT INTO friendships (a, b, conversation_id, tier, created_at, expires_at)
    VALUES (LEAST(?::uuid, ?::uuid), GREATEST(?::uuid, ?::uuid), ?, 'temporary', ?, ?)
    ON CONFLICT (a,b) DO UPDATE SET expires_at = EXCLUDED.expires_at
    WHERE friendships.tier = 'temporary' AND friendships.expires_at <= EXCLUDED.created_at
      AND friendships.conversation_id = EXCLUDED.conversation_id"""
  def befriend(
    connection: Connection,
    x: AccountId,
    y: AccountId,
    conversation: ConversationId,
    now: Timestamp,
    expiresAt: Timestamp
  ): IO[Unit] =
    connection.run(
      Update[(AccountId, AccountId, AccountId, AccountId, ConversationId, Timestamp, Timestamp)](befriendSql)
        .run((x, y, x, y, conversation, now, expiresAt))
    )
      .flatMap(n => IO.raiseUnless(n == 1)(new IllegalStateException("Friendship not established")))

  private val promoteSql: String =
    """UPDATE friendships SET tier = 'permanent', expires_at = NULL
    WHERE a = LEAST(?::uuid, ?::uuid) AND b = GREATEST(?::uuid, ?::uuid)
      AND tier = 'temporary' AND expires_at > ?"""
  def promote(connection: Connection, x: AccountId, y: AccountId, now: Timestamp): IO[Boolean] =
    connection.run(
      Update[(AccountId, AccountId, AccountId, AccountId, Timestamp)](promoteSql)
        .run((x, y, x, y, now))
    ).map(_ == 1)

  private val extendSql: String =
    """UPDATE friendships SET expires_at = GREATEST(expires_at, ?)
    WHERE conversation_id = ? AND tier = 'temporary' AND (a = ? OR b = ?)"""
  def extend(
    connection: Connection,
    conversation: ConversationId,
    author: AccountId,
    expiresAt: Timestamp
  ): IO[Unit] =
    connection.run(
      Update[(Timestamp, ConversationId, AccountId, AccountId)](extendSql)
        .run((expiresAt, conversation, author, author))
    ).void

  private val removeSql: String =
    """DELETE FROM friendships WHERE a = LEAST(?::uuid, ?::uuid) AND b = GREATEST(?::uuid, ?::uuid)"""
  def remove(connection: Connection, x: AccountId, y: AccountId): IO[Boolean] =
    connection.run(
      Update[(AccountId, AccountId, AccountId, AccountId)](removeSql)
        .run((x, y, x, y))
    ).map(_ == 1)
