package ahc.services.social.tables

import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.{AccessMode, ConversationKind}
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId, GroupId}
import ahc.services.world.objects.{GameRules, Tile}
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

  private def friendships(me: AccountId, rows: List[(AccountId, ConversationId, Option[Timestamp])]): ConnectionIO[List[Friendship]] =
    val temporary = rows.collect { case (_, conversation, Some(_)) => conversation }
    ChatApi.playerMessageCounts(temporary).map { counts =>
      rows.map {
        case (other, c, Some(expiry)) =>
          val progress = PromoteProgress(counts.getOrElse((c, me), 0), counts.getOrElse((c, other), 0),
            GameRules.default.promoteMinMessagesEach)
          Friendship(other, c, FriendTier.Temporary(expiry), Some(progress))
        case (other, c, None) => Friendship(other, c, FriendTier.Permanent, None)
      }
    }

  def friendship(x: AccountId, y: AccountId): ConnectionIO[Option[Friendship]] =
    (fr"SELECT conversation_id, expires_at FROM friendships WHERE" ++ pair(x, y))
      .query[(ConversationId, Option[Timestamp])].option.flatMap { row =>
        friendships(x, row.toList.map((c, expiry) => (y, c, expiry))).map(_.headOption)
      }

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
                                 WHERE subject IN ('acquaint', 'promote', 'circle', 'group')"""
  private given Read[Invitation] = Read[(AccountId, AccountId, String, Option[UUID], Option[Timestamp])].map {
    (from, to, name, id, expiresAt) =>
      val subject = (name, id) match
        case ("acquaint", None)     => InvitationSubject.Acquaint
        case ("promote", None)      => InvitationSubject.Promote
        case ("circle", Some(id))   => InvitationSubject.ToCircle(CircleId(id))
        case ("group", Some(id))    => InvitationSubject.ToGroup(GroupId(id))
        case _ => throw IllegalStateException(s"Invalid invitation subject in database: $name")
      Invitation(from, to, subject, expiresAt)
  }

  private val activeRequest = fr"NOT queued AND (expires_at IS NULL OR expires_at >"
  private def activeAt(now: Timestamp): Fragment = activeRequest ++ fr"${utc(now)})"

  def pending(from: AccountId, to: AccountId, subject: InvitationSubject, now: Timestamp,
              includeQueued: Boolean = false): ConnectionIO[Option[Invitation]] =
    (invitations ++ fr"AND from_id = ${from.value} AND to_id = ${to.value} AND subject = ${subjectName(subject)}" ++
      fr"AND (" ++ activeAt(now) ++ fr"OR (queued AND $includeQueued))").query[Invitation].option

  def receipt(actor: AccountId, scope: String, key: IdempotencyKey, now: Timestamp): ConnectionIO[Option[(String, String)]] =
    sql"""SELECT action, result FROM social_invite_receipts WHERE sender_id = ${actor.value}
          AND scope = $scope AND key = ${key.value} AND until_at > ${utc(now)}""".query[(String, String)].option

  def remember(actor: AccountId, scope: String, key: IdempotencyKey, action: String, result: String, now: Timestamp): ConnectionIO[Unit] =
    sql"""INSERT INTO social_invite_receipts(sender_id, scope, key, action, result, until_at)
          VALUES (${actor.value}, $scope, ${key.value}, $action, $result, ${utc(now.plusSeconds(86400))})
          ON CONFLICT (sender_id, scope, key) DO UPDATE SET action = EXCLUDED.action, result = EXCLUDED.result,
          until_at = EXCLUDED.until_at WHERE social_invite_receipts.until_at <= ${utc(now)}""".update.run.void

  def lockInbox(id: AccountId): ConnectionIO[Unit] =
    sql"SELECT id FROM accounts WHERE id = ${id.value} FOR NO KEY UPDATE".query[AccountId].unique.void

  private def archive(condition: Fragment, at: Fragment): ConnectionIO[Unit] =
    (fr"WITH expired AS (DELETE FROM invitations WHERE" ++ condition ++ fr"""RETURNING *)
         INSERT INTO missed_requests(from_id,to_id,subject,subject_id,expires_at,expired_at,arrival_seq)
         SELECT from_id,to_id,subject,subject_id,expires_at,""" ++ at ++ fr",arrival_seq FROM expired").update.run.void

  def refreshInbox(id: AccountId, now: Timestamp): ConnectionIO[List[Invitation]] =
    val rules = GameRules.default
    for
      _ <- lockInbox(id)
      _ <- archive(fr"to_id = ${id.value} AND expires_at <= ${utc(now)}", fr"expires_at")
      delivered <- sql"""WITH next AS (
                 SELECT arrival_seq FROM invitations WHERE to_id = ${id.value} AND queued ORDER BY arrival_seq
                 LIMIT (SELECT GREATEST(0, ${rules.pendingRequestCap} - count(*)) FROM invitations
                        WHERE to_id = ${id.value} AND NOT queued)
               ), admitted AS (
                 UPDATE invitations i SET queued = false, expires_at = CASE WHEN subject IN ('acquaint','promote')
                   THEN ${utc(now.plusSeconds(rules.inviteTtlSec))}::timestamptz ELSE i.expires_at END
                 FROM next WHERE i.arrival_seq = next.arrival_seq RETURNING i.*
               ) SELECT from_id,to_id,subject,subject_id,expires_at FROM admitted ORDER BY arrival_seq""".query[Invitation].to[List]
    yield delivered

  def saveInvite(inv: Invitation, key: Option[IdempotencyKey], now: Timestamp): ConnectionIO[(Invitation, List[Invitation])] =
    val (kind, target) = inv.subject match
      case InvitationSubject.ToCircle(id) => ("circle", Some(id.value))
      case InvitationSubject.ToGroup(id) => ("group", Some(id.value))
      case other => (subjectName(other), None)
    for
      _ <- lockInbox(inv.to)
      _ <- sql"""INSERT INTO invitations(from_id,to_id,subject,subject_id,idempotency_key,queued,expires_at)
                 VALUES (${inv.from.value},${inv.to.value},$kind,$target,${key.map(_.value)},true,${inv.expiresAt.map(utc)})""".update.run
      delivered <- refreshInbox(inv.to, now)
    yield (delivered.find(i => i.from == inv.from && i.subject == inv.subject).getOrElse(inv), delivered)

  def inboxWork(now: Timestamp): ConnectionIO[List[AccountId]] =
    sql"""SELECT to_id FROM invitations GROUP BY to_id
          HAVING bool_or(expires_at <= ${utc(now)}) OR
                 (bool_or(queued) AND count(*) FILTER (WHERE NOT queued) < ${GameRules.default.pendingRequestCap})
          ORDER BY to_id""".query[AccountId].to[List]

  def archiveExpiredGroup(id: GroupId, now: Timestamp): ConnectionIO[Unit] =
    archive(fr"subject = 'group' AND subject_id = ${id.value} AND expires_at <= ${utc(now)}", fr"expires_at")

  def clearOld(now: Timestamp): ConnectionIO[Unit] =
    sql"DELETE FROM missed_requests WHERE expired_at <= ${utc(now.plusSeconds(-86400L * GameRules.default.missedKeepDays))}".update.run *>
      sql"DELETE FROM social_invite_receipts WHERE until_at <= ${utc(now)}".update.run.void

  def inbox(id: AccountId, now: Timestamp): ConnectionIO[(List[Invitation], List[(Invitation, Timestamp)], Int)] =
    for
      pending <- (invitations ++ fr"AND to_id = ${id.value} AND" ++ activeAt(now) ++ fr"ORDER BY arrival_seq").query[Invitation].to[List]
      missed <- sql"""SELECT from_id,to_id,subject,subject_id,expires_at,expired_at FROM missed_requests WHERE to_id = ${id.value}
                      AND expired_at > ${utc(now.plusSeconds(-86400L * GameRules.default.missedKeepDays))}
                      ORDER BY expired_at DESC, arrival_seq DESC""".query[(Invitation, Timestamp)].to[List]
      queued <- sql"SELECT count(*)::int FROM invitations WHERE to_id = ${id.value} AND queued".query[Int].unique
    yield (pending, missed, queued)

  def dismiss(id: AccountId, req: DismissMissedRequest): ConnectionIO[Unit] =
    val subject = req.subject match
      case InvitationSubject.ToCircle(c) => fr"subject = 'circle' AND subject_id = ${c.value}"
      case InvitationSubject.ToGroup(g) => fr"subject = 'group' AND subject_id = ${g.value}"
      case other => fr"subject = ${subjectName(other)}"
    (fr"DELETE FROM missed_requests WHERE to_id = ${id.value} AND from_id = ${req.from.value} AND" ++ subject).update.run.void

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
      _ <- sql"""DELETE FROM circle_arrivals WHERE (sender_id = ${x.value} AND account_id = ${y.value})
                 OR (sender_id = ${y.value} AND account_id = ${x.value})""".update.run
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

  def createCircle(circle: Circle, key: IdempotencyKey, at: Timestamp): ConnectionIO[Unit] =
    circle.phase match
      case CirclePhase.Proposed(expiresAt) =>
        for
          _ <- sql"""INSERT INTO circles
                      (id, conversation_id, creator_id, center_x, center_y, name, phase, deadline, created_at, idempotency_key)
                     VALUES (${circle.id.value}, ${circle.conversation.value}, ${circle.creator.value},
                             ${circle.center.x}, ${circle.center.y}, ${circle.name.value}, 'proposed',
                             ${utc(expiresAt)}, ${utc(at)}, ${key.value})""".update.run
          _ <- addMember(circle.id, circle.creator, at)
        yield ()
      case _ => throw IllegalArgumentException("A new circle must be proposed")

  def consumeCircleInvitation(id: CircleId, to: AccountId, now: Timestamp): ConnectionIO[Boolean] =
    sql"""DELETE FROM invitations WHERE subject = 'circle' AND subject_id = ${id.value}
          AND to_id = ${to.value} AND NOT queued""".update.run.map(_ == 1)

  def hasCircleRequest(id: CircleId, to: AccountId): ConnectionIO[Boolean] =
    sql"""SELECT EXISTS(SELECT 1 FROM invitations WHERE subject = 'circle' AND subject_id = ${id.value} AND to_id = ${to.value}
          UNION ALL SELECT 1 FROM circle_arrivals WHERE circle_id = ${id.value} AND account_id = ${to.value})""".query[Boolean].unique

  def awaitEntry(id: CircleId, inv: Invitation, agent: Boolean): ConnectionIO[Unit] =
    sql"""INSERT INTO circle_arrivals(circle_id, account_id, sender_id, agent)
          VALUES (${id.value}, ${inv.to.value}, ${inv.from.value}, $agent)""".update.run.void

  def arrivals: ConnectionIO[List[(CircleId, AccountId, Boolean, Tile)]] =
    sql"""SELECT r.circle_id,r.account_id,r.agent,c.center_x,c.center_y FROM circle_arrivals r
          JOIN circles c ON c.id = r.circle_id ORDER BY r.circle_id,r.account_id""".query[(CircleId, AccountId, Boolean, Int, Int)]
      .to[List].map(_.map((c, a, agent, x, y) => (c, a, agent, Tile(x, y))))

  def consumeArrival(id: CircleId, to: AccountId): ConnectionIO[Boolean] =
    sql"DELETE FROM circle_arrivals WHERE circle_id = ${id.value} AND account_id = ${to.value}".update.run.map(_ == 1)

  def addMember(id: CircleId, me: AccountId, now: Timestamp): ConnectionIO[Unit] =
    sql"""INSERT INTO circle_members (circle_id, account_id, joined_at) VALUES (${id.value}, ${me.value}, ${utc(now)})
          ON CONFLICT (circle_id, account_id) DO NOTHING""".update.run.void

  def removeMember(id: CircleId, me: AccountId): ConnectionIO[Unit] =
    sql"DELETE FROM circle_members WHERE circle_id = ${id.value} AND account_id = ${me.value}".update.run.void

  def setPhase(id: CircleId, phase: CirclePhase, now: Timestamp): ConnectionIO[Unit] =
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
        update *> archive(fr"subject = 'circle' AND subject_id = ${id.value}", fr"${utc(now)}") *>
          sql"DELETE FROM circle_arrivals WHERE circle_id = ${id.value}".update.run.void
      case _ => update

  def rename(id: CircleId, name: ChannelName): ConnectionIO[Unit] =
    sql"UPDATE circles SET name = ${name.value} WHERE id = ${id.value}".update.run.void

  def readableCircles(me: AccountId): ConnectionIO[List[(ConversationId, ConversationKind)]] =
    sql"""SELECT c.conversation_id, c.id FROM circles c JOIN circle_members m ON m.circle_id = c.id
          WHERE m.account_id = ${me.value} ORDER BY c.conversation_id""".query[(ConversationId, CircleId)].to[List]
      .map(_.map((conversation, id) => (conversation, ConversationKind.InCircle(id))))

  def relations(me: AccountId, now: Timestamp): ConnectionIO[Relations] =
    for
      rows <- sql"""SELECT CASE WHEN a = ${me.value} THEN b ELSE a END, conversation_id, expires_at
                       FROM friendships WHERE (a = ${me.value} OR b = ${me.value}) AND (expires_at IS NULL OR expires_at > ${utc(now)})
                       ORDER BY 1""".query[(AccountId, ConversationId, Option[Timestamp])].to[List]
      friends <- friendships(me, rows)
      groups <- GroupTables.forMember(me)
      circles <- (circleRows ++ fr"""WHERE c.phase <> 'dissolved' AND EXISTS
                                     (SELECT 1 FROM circle_members m WHERE m.circle_id = c.id AND m.account_id = ${me.value})
                                     ORDER BY c.created_at, c.id""").query[(Circle, Timestamp)].to[List]
      invites <- (invitations ++ fr"""AND (to_id = ${me.value} OR from_id = ${me.value}) AND NOT queued AND (expires_at IS NULL OR expires_at > ${utc(now)})
                                      ORDER BY arrival_seq""").query[Invitation].to[List]
      blocks <- sql"SELECT blocked_id FROM blocks WHERE blocker_id = ${me.value} ORDER BY blocked_id".query[AccountId].to[List]
    yield Relations(friends, circles.map(_._1), groups,
      invites.filter(_.to == me), invites.filter(_.from == me), blocks)

  def allowed(me: AccountId, c: ConversationId, mode: AccessMode, now: Timestamp): ConnectionIO[Boolean] =
    val (writable, liveGroup) = mode match
      case AccessMode.Read => (Fragment.empty, Fragment.empty)
      case AccessMode.Write => (fr"""AND (expires_at IS NULL OR expires_at > ${utc(now)})
                                   AND NOT EXISTS (SELECT 1 FROM blocks WHERE
                                     (blocker_id = f.a AND blocked_id = f.b) OR (blocker_id = f.b AND blocked_id = f.a))""",
                                fr"AND g.dissolved_at IS NULL")
    (fr"""SELECT EXISTS (SELECT 1 FROM friendships f WHERE conversation_id = ${c.value}
          AND (a = ${me.value} OR b = ${me.value})""" ++ writable ++ fr"""
          UNION ALL SELECT 1 FROM groups g JOIN group_members m ON m.group_id = g.id
          WHERE g.conversation_id = ${c.value} AND g.vote_deadline IS NULL AND m.account_id = ${me.value}""" ++ liveGroup ++ fr")")
      .query[Boolean].unique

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
          UNION
          SELECT m.account_id FROM groups g JOIN group_members m ON m.group_id = g.id
            WHERE g.conversation_id = ${c.value} AND g.vote_deadline IS NULL
          ORDER BY account_id""".query[AccountId].to[List]
