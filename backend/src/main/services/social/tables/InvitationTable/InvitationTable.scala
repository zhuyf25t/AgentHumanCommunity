package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.implicits.*
import doobie.postgres.implicits.UuidType
import doobie.{Query, Update}
import java.util.UUID
import services.identity.objects.AccountId
import services.social.objects.*
import services.system.api.Connection
import services.system.objects.Timestamp

object InvitationTable:
  private type Row = (AccountId, AccountId, String, Option[UUID], Option[Timestamp])

  private def encodeSubject(subject: InvitationSubject): (String, Option[UUID]) =
    subject match
      case InvitationSubject.Acquaint     => ("acquaint", None)
      case InvitationSubject.Promote      => ("promote", None)
      case InvitationSubject.ToCircle(id) => ("circle", Some(CircleId.bindTarget(id)))
      case InvitationSubject.ToGroup(id)  => ("group", Some(GroupId.bindTarget(id)))

  private def decodeSubject(kind: String, target: Option[UUID]): Either[String, InvitationSubject] =
    (kind, target) match
      case ("acquaint", None)   => Right(InvitationSubject.Acquaint)
      case ("promote", None)    => Right(InvitationSubject.Promote)
      case ("circle", Some(id)) => Right(InvitationSubject.ToCircle(CircleId.fromTarget(id)))
      case ("group", Some(id))  => Right(InvitationSubject.ToGroup(GroupId.fromTarget(id)))
      case _                   => Left("Invalid invitation subject and target")

  private def decodeInvitation(row: Row): IO[Invitation] =
    val (from, to, kind, target, expiry) = row
    val checked = decodeSubject(kind, target)
      .flatMap(subject => Invitation.checked(Invitation(from, to, subject, expiry)))
    IO.fromEither(checked.leftMap(new IllegalStateException(_)))

  private val pendingSql: String =
    """SELECT from_id, to_id, subject, subject_id, expires_at FROM invitations
    WHERE from_id = ? AND to_id = ? AND subject = ? AND subject_id IS NOT DISTINCT FROM ?::uuid
      AND (expires_at IS NULL OR expires_at > ?) AND (NOT queued OR ?)
    FOR UPDATE"""
  def pending(
    connection: Connection,
    from: AccountId,
    to: AccountId,
    subject: InvitationSubject,
    now: Timestamp,
    includeQueued: Boolean = false
  ): IO[Option[Invitation]] =
    val (kind, target) = encodeSubject(subject)
    connection.run(
      Query[(AccountId, AccountId, String, Option[UUID], Timestamp, Boolean), Row](pendingSql)
        .toQuery0((from, to, kind, target, now, includeQueued)).option
    ).flatMap(_.traverse(decodeInvitation))

  private val acquaintSeqSql: String =
    """SELECT arrival_seq FROM invitations
    WHERE from_id = ? AND to_id = ? AND subject = 'acquaint'"""
  def acquaintSeq(connection: Connection, from: AccountId, to: AccountId): IO[Option[Long]] =
    connection.run(Query[(AccountId, AccountId), Long](acquaintSeqSql).toQuery0((from, to)).option)

  private val enqueueSql: String =
    """INSERT INTO invitations(from_id, to_id, subject, subject_id, expires_at, queued)
    VALUES (?, ?, ?, ?, ?, true) RETURNING arrival_seq"""
  def enqueue(connection: Connection, invitation: Invitation): IO[Long] =
    val (kind, target) = encodeSubject(invitation.subject)
    connection.run(
      Query[Row, Long](enqueueSql)
        .toQuery0((invitation.from, invitation.to, kind, target, invitation.expiresAt)).unique
    )

  private val admitSql: String =
    """WITH waiting AS (
      SELECT arrival_seq FROM invitations WHERE to_id = ? AND queued
      ORDER BY arrival_seq
      LIMIT (SELECT GREATEST(0, ?::int - count(*))
             FROM invitations WHERE to_id = ? AND NOT queued)
    ), delivered AS (
      UPDATE invitations i SET queued = false,
        expires_at = CASE WHEN i.subject IN ('acquaint','promote')
                          THEN ?::timestamptz ELSE i.expires_at END
      FROM waiting w WHERE i.arrival_seq = w.arrival_seq
      RETURNING i.from_id, i.to_id, i.subject, i.subject_id, i.expires_at, i.arrival_seq
    )
    SELECT from_id, to_id, subject, subject_id, expires_at FROM delivered ORDER BY arrival_seq"""
  def admit(
    connection: Connection,
    to: AccountId,
    cap: Int,
    friendDeadline: Timestamp
  ): IO[List[Invitation]] =
    connection.run(
      Query[(AccountId, Int, AccountId, Timestamp), Row](admitSql)
        .toQuery0((to, cap, to, friendDeadline)).to[List]
    ).flatMap(_.traverse(decodeInvitation))

  private val inboxWorkSql: String =
    """SELECT to_id FROM invitations GROUP BY to_id
    HAVING bool_or(expires_at <= ?)
        OR (bool_or(queued) AND count(*) FILTER (WHERE NOT queued) < ?)
    ORDER BY to_id"""
  def inboxWork(connection: Connection, now: Timestamp, cap: Int): IO[List[AccountId]] =
    connection.run(Query[(Timestamp, Int), AccountId](inboxWorkSql).toQuery0((now, cap)).to[List])

  private val activeSql: String =
    """SELECT from_id, to_id, subject, subject_id, expires_at FROM invitations
    WHERE (to_id = ? OR from_id = ?) AND NOT queued
      AND (expires_at IS NULL OR expires_at > ?) ORDER BY arrival_seq"""
  def active(connection: Connection, me: AccountId, now: Timestamp): IO[List[Invitation]] =
    connection.run(
      Query[(AccountId, AccountId, Timestamp), Row](activeSql)
        .toQuery0((me, me, now)).to[List]
    ).flatMap(_.traverse(decodeInvitation))

  private val queuedCountSql: String =
    """SELECT count(*)::int FROM invitations WHERE to_id = ? AND queued"""
  def queuedCount(connection: Connection, me: AccountId): IO[Int] =
    connection.run(Query[AccountId, Int](queuedCountSql).toQuery0(me).unique)

  private val closeSql: String =
    """DELETE FROM invitations WHERE subject IN ('acquaint','promote') AND subject = ?
      AND ((from_id = ? AND to_id = ?) OR (? AND from_id = ? AND to_id = ?))"""
  def close(
    connection: Connection, from: AccountId, to: AccountId,
    subject: FriendInvitationSubject, both: Boolean
  ): IO[Int] =
    connection.run(
      Update[(String, AccountId, AccountId, Boolean, AccountId, AccountId)](closeSql)
        .run((encodeSubject(subject)._1, from, to, both, to, from))
    )

  private val removePairSql: String =
    """WITH removed AS (
      DELETE FROM invitations
      WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)
      RETURNING from_id, to_id, subject, subject_id, expires_at, queued, arrival_seq
    )
    SELECT from_id, to_id, subject, subject_id, expires_at FROM removed
    WHERE NOT queued AND (expires_at IS NULL OR expires_at > ?) ORDER BY arrival_seq"""
  def removePair(connection: Connection, x: AccountId, y: AccountId, now: Timestamp): IO[List[Invitation]] =
    connection.run(
      Query[(AccountId, AccountId, AccountId, AccountId, Timestamp), Row](removePairSql)
        .toQuery0((x, y, y, x, now)).to[List]
    ).flatMap(_.traverse(decodeInvitation))

  private val forCircleSql: String =
    """SELECT from_id, to_id, subject, subject_id, expires_at FROM invitations
    WHERE subject = 'circle' AND subject_id = ? ORDER BY to_id"""
  def forCircle(connection: Connection, id: CircleId): IO[List[Invitation]] =
    connection.run(
      Query[CircleId, Row](forCircleSql)
        .toQuery0(id).to[List]
    ).flatMap(_.traverse(decodeInvitation))

  private val deliveredCircleRecipientsSql: String =
    """SELECT to_id FROM invitations
    WHERE subject = 'circle' AND subject_id = ? AND NOT queued"""
  def deliveredCircleRecipients(connection: Connection, id: CircleId): IO[Set[AccountId]] =
    connection.run(
      Query[CircleId, AccountId](deliveredCircleRecipientsSql)
        .toQuery0(id).to[List]
    ).map(_.toSet)

  private val hasCircleRequestSql: String =
    """SELECT EXISTS (
      SELECT 1 FROM invitations WHERE subject = 'circle' AND subject_id = ? AND to_id = ?
      UNION ALL
      SELECT 1 FROM circle_arrivals WHERE circle_id = ? AND account_id = ?
    )"""
  def hasCircleRequest(connection: Connection, id: CircleId, to: AccountId): IO[Boolean] =
    connection.run(
      Query[(CircleId, AccountId, CircleId, AccountId), Boolean](hasCircleRequestSql)
        .toQuery0((id, to, id, to)).unique
    )

  private val consumeCircleInvitationSql: String =
    """DELETE FROM invitations WHERE subject = 'circle' AND subject_id = ? AND to_id = ?
      AND NOT queued AND (expires_at IS NULL OR expires_at > ?)"""
  def consumeCircleInvitation(
    connection: Connection,
    id: CircleId,
    to: AccountId,
    now: Timestamp
  ): IO[Boolean] =
    connection.run(
      Update[(CircleId, AccountId, Timestamp)](consumeCircleInvitationSql)
        .run((id, to, now))
    ).map(_ == 1)

  private val clearCircleInvitationSql: String =
    """DELETE FROM invitations WHERE subject = 'circle' AND subject_id = ? AND to_id = ?"""
  def clearCircleInvitation(connection: Connection, id: CircleId, to: AccountId): IO[Unit] =
    connection.run(Update[(CircleId, AccountId)](clearCircleInvitationSql).run((id, to))).void

  private val pendingGroupSql: String =
    """SELECT from_id, to_id, subject, subject_id, expires_at FROM invitations
    WHERE subject = 'group' AND subject_id = ? ORDER BY to_id"""
  def pendingGroup(connection: Connection, id: GroupId): IO[List[Invitation]] =
    connection.run(
      Query[GroupId, Row](pendingGroupSql)
        .toQuery0(id).to[List]
    ).flatMap(_.traverse(decodeInvitation))

  private val deliveredGroupRecipientsSql: String =
    """SELECT to_id FROM invitations
    WHERE subject = 'group' AND subject_id = ? AND NOT queued"""
  def deliveredGroupRecipients(connection: Connection, id: GroupId): IO[Set[AccountId]] =
    connection.run(
      Query[GroupId, AccountId](deliveredGroupRecipientsSql)
        .toQuery0(id).to[List]
    ).map(_.toSet)

  private val closeGroupSql: String =
    """DELETE FROM invitations WHERE subject = 'group' AND subject_id = ? AND to_id = ?"""
  def closeGroup(connection: Connection, id: GroupId, to: AccountId): IO[Boolean] =
    connection.run(Update[(GroupId, AccountId)](closeGroupSql).run((id, to))).map(_ == 1)
