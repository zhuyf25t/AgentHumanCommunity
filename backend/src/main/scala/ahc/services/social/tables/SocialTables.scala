package ahc.services.social.tables

import ahc.services.chat.objects.{AccessMode, ConversationKind}
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId}
import ahc.services.world.objects.Tile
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
  private given Get[CircleId] = Get[UUID].map(CircleId.apply)
  private given Get[ChannelName] = Get[String].temap(ChannelName.parse)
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

  private def subjectName(s: InvitationSubject): String = s match
    case InvitationSubject.Acquaint => "acquaint"
    case InvitationSubject.Promote  => "promote"
    case _ => throw IllegalArgumentException("Not a friendship invitation")

  private val invitations = fr"""SELECT from_id, to_id, subject, subject_id, expires_at FROM invitations
                                 WHERE subject IN ('acquaint', 'promote', 'circle')"""
  private given Read[Invitation] = Read[(AccountId, AccountId, String, Option[CircleId], Timestamp)].map {
    (from, to, name, id, expiresAt) =>
      val subject = (name, id) match
        case ("acquaint", None)     => InvitationSubject.Acquaint
        case ("promote", None)      => InvitationSubject.Promote
        case ("circle", Some(circle)) => InvitationSubject.ToCircle(circle)
        case _ => throw IllegalStateException(s"Invalid invitation subject in database: $name")
      Invitation(from, to, subject, expiresAt)
  }

  def pending(from: AccountId, to: AccountId, subject: InvitationSubject, now: Timestamp): ConnectionIO[Option[Invitation]] =
    (invitations ++ fr"AND from_id = ${from.value} AND to_id = ${to.value} AND subject = ${subjectName(subject)} AND expires_at > ${utc(now)}")
      .query[Invitation].option

  def replay(from: AccountId, key: IdempotencyKey, now: Timestamp): ConnectionIO[Option[Invitation]] =
    (invitations ++ fr"AND from_id = ${from.value} AND subject IN ('acquaint', 'promote') AND idempotency_key = ${key.value} AND expires_at > ${utc(now)}")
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


  private val circleRows =
    fr"""SELECT c.id, c.conversation_id, c.creator_id, c.center_x, c.center_y, c.name, c.phase, c.deadline, c.openness,
                ARRAY(SELECT m.account_id FROM circle_members m WHERE m.circle_id = c.id
                      ORDER BY m.joined_at, (m.account_id = c.creator_id) DESC, m.account_id), c.created_at
         FROM circles c"""

  private given Read[Circle] =
    Read[(CircleId, ConversationId, AccountId, Int, Int, ChannelName, String, Option[Timestamp], Option[String], Array[UUID])].map {
      (id, conversation, creator, x, y, name, phase, deadline, openness, members) =>
        val state = (phase, deadline, openness) match
          case ("proposed", Some(end), None)   => CirclePhase.Proposed(end)
          case ("forming", Some(end), None)    => CirclePhase.Forming(end)
          case ("settled", None, Some("open")) => CirclePhase.Settled(Openness.Open)
          case ("settled", None, Some("closed")) => CirclePhase.Settled(Openness.Closed)
          case ("dissolved", None, None)       => CirclePhase.Dissolved
          case _ => throw IllegalStateException(s"Invalid circle phase in database: $phase")
        Circle(id, conversation, creator, Tile(x, y), name, state, members.iterator.map(AccountId.apply).toList)
    }

  private def findCircle(condition: Fragment): ConnectionIO[Option[Circle]] =
    (circleRows ++ condition).query[(Circle, Timestamp)].option.map(_.map(_._1))

  def circleByKey(creator: AccountId, key: IdempotencyKey): ConnectionIO[Option[Circle]] =
    findCircle(fr"WHERE c.creator_id = ${creator.value} AND c.idempotency_key = ${key.value}")

  def circleByConversation(c: ConversationId): ConnectionIO[Option[Circle]] =
    findCircle(fr"WHERE c.conversation_id = ${c.value}")

  def lockCircle(id: CircleId): ConnectionIO[Option[Circle]] =
    // Read members in a new statement after acquiring the row lock, so preceding writers are visible.
    sql"SELECT id FROM circles WHERE id = ${id.value} FOR UPDATE".query[CircleId].option.flatMap {
      case Some(_) => findCircle(fr"WHERE c.id = ${id.value}")
      case None    => Option.empty[Circle].pure[ConnectionIO]
    }

  def liveCircles: ConnectionIO[List[(Circle, Timestamp)]] =
    (circleRows ++ fr"WHERE c.phase <> 'dissolved' ORDER BY c.created_at, c.id").query[(Circle, Timestamp)].to[List]

  def createCircle(circle: Circle, key: IdempotencyKey, at: Timestamp, invitees: List[AccountId]): ConnectionIO[Unit] =
    circle.phase match
      case CirclePhase.Proposed(expiresAt) =>
        val recipients = invitees.filterNot(_ == circle.creator).distinct.map(_.value).toArray
        for
          _ <- sql"""INSERT INTO circles
                      (id, conversation_id, creator_id, center_x, center_y, name, phase, deadline, created_at, idempotency_key)
                     VALUES (${circle.id.value}, ${circle.conversation.value}, ${circle.creator.value},
                             ${circle.center.x}, ${circle.center.y}, ${circle.name.value}, 'proposed',
                             ${utc(expiresAt)}, ${utc(at)}, ${key.value})""".update.run
          _ <- addMember(circle.id, circle.creator, at)
          _ <- sql"""INSERT INTO invitations (from_id, to_id, subject, subject_id, expires_at)
                     SELECT ${circle.creator.value}, r.id, 'circle', ${circle.id.value}, ${utc(expiresAt)}
                     FROM unnest($recipients::uuid[]) AS r(id)
                     WHERE NOT EXISTS (SELECT 1 FROM blocks b
                       WHERE (b.blocker_id = r.id AND b.blocked_id = ${circle.creator.value})
                          OR (b.blocker_id = ${circle.creator.value} AND b.blocked_id = r.id))""".update.run
        yield ()
      case _ => throw IllegalArgumentException("A new circle must be proposed")

  def consumeCircleInvitation(id: CircleId, to: AccountId, now: Timestamp): ConnectionIO[Boolean] =
    sql"""DELETE FROM invitations WHERE subject = 'circle' AND subject_id = ${id.value}
          AND to_id = ${to.value} AND expires_at > ${utc(now)}""".update.run.map(_ == 1)

  def addMember(id: CircleId, me: AccountId, now: Timestamp): ConnectionIO[Unit] =
    sql"""INSERT INTO circle_members (circle_id, account_id, joined_at) VALUES (${id.value}, ${me.value}, ${utc(now)})
          ON CONFLICT (circle_id, account_id) DO NOTHING""".update.run.void

  def removeMember(id: CircleId, me: AccountId): ConnectionIO[Unit] =
    sql"DELETE FROM circle_members WHERE circle_id = ${id.value} AND account_id = ${me.value}".update.run.void

  def setPhase(id: CircleId, phase: CirclePhase): ConnectionIO[Unit] =
    val columns = phase match
      case CirclePhase.Proposed(end) => fr"phase = 'proposed', deadline = ${utc(end)}, openness = NULL"
      case CirclePhase.Forming(end)  => fr"phase = 'forming', deadline = ${utc(end)}, openness = NULL"
      case CirclePhase.Settled(openness) =>
        val value = openness match
          case Openness.Open   => "open"
          case Openness.Closed => "closed"
        fr"phase = 'settled', deadline = NULL, openness = $value"
      case CirclePhase.Dissolved => fr"phase = 'dissolved', deadline = NULL, openness = NULL"
    val update = (fr"UPDATE circles SET" ++ columns ++ fr"WHERE id = ${id.value}").update.run.void
    phase match
      case CirclePhase.Dissolved =>
        update *> sql"DELETE FROM invitations WHERE subject = 'circle' AND subject_id = ${id.value}".update.run.void
      case _ => update

  def rename(id: CircleId, name: ChannelName): ConnectionIO[Unit] =
    sql"UPDATE circles SET name = ${name.value} WHERE id = ${id.value}".update.run.void

  def readableCircles(me: AccountId): ConnectionIO[List[(ConversationId, ConversationKind)]] =
    sql"""SELECT c.conversation_id, c.id FROM circles c JOIN circle_members m ON m.circle_id = c.id
          WHERE m.account_id = ${me.value} ORDER BY c.conversation_id""".query[(ConversationId, CircleId)].to[List]
      .map(_.map((conversation, id) => (conversation, ConversationKind.InCircle(id))))

  def relations(me: AccountId, now: Timestamp): ConnectionIO[Relations] =
    for
      friends <- sql"""SELECT CASE WHEN a = ${me.value} THEN b ELSE a END, conversation_id, expires_at
                       FROM friendships WHERE (a = ${me.value} OR b = ${me.value}) AND (expires_at IS NULL OR expires_at > ${utc(now)})
                       ORDER BY 1""".query[(AccountId, ConversationId, Option[Timestamp])].to[List]
      circles <- (circleRows ++ fr"""WHERE c.phase <> 'dissolved' AND EXISTS
                                     (SELECT 1 FROM circle_members m WHERE m.circle_id = c.id AND m.account_id = ${me.value})
                                     ORDER BY c.created_at, c.id""").query[(Circle, Timestamp)].to[List]
      invites <- (invitations ++ fr"""AND (to_id = ${me.value} OR from_id = ${me.value}) AND expires_at > ${utc(now)}
                                      ORDER BY expires_at, from_id, to_id, subject, subject_id""").query[Invitation].to[List]
      blocks <- sql"SELECT blocked_id FROM blocks WHERE blocker_id = ${me.value} ORDER BY blocked_id".query[AccountId].to[List]
    yield Relations(friends.map((other, c, exp) => Friendship(other, c, tier(exp))), circles.map(_._1), Nil,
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

  def audience(c: ConversationId): ConnectionIO[List[AccountId]] =
    sql"""SELECT a AS account_id FROM friendships WHERE conversation_id = ${c.value}
          UNION
          SELECT b FROM friendships WHERE conversation_id = ${c.value}
          UNION
          SELECT m.account_id FROM circles c JOIN circle_members m ON m.circle_id = c.id
            WHERE c.conversation_id = ${c.value}
          ORDER BY account_id""".query[AccountId].to[List]
