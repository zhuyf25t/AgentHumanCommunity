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

object MissedRequestTable:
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

  private val archiveExpiredSql: String =
    """WITH moved AS (
      DELETE FROM invitations WHERE to_id = ? AND expires_at <= ?
      RETURNING from_id, to_id, subject, subject_id, expires_at, arrival_seq
    )
    INSERT INTO missed_requests(from_id, to_id, subject, subject_id, expires_at, expired_at, arrival_seq)
    SELECT from_id, to_id, subject, subject_id, expires_at, expires_at, arrival_seq FROM moved"""
  def archiveExpired(connection: Connection, to: AccountId, now: Timestamp): IO[Int] =
    connection.run(Update[(AccountId, Timestamp)](archiveExpiredSql).run((to, now)))

  private val archiveExpiredGroupSql: String =
    """WITH moved AS (
      DELETE FROM invitations WHERE subject = 'group' AND subject_id = ? AND expires_at <= ?
      RETURNING from_id, to_id, subject, subject_id, expires_at, arrival_seq
    )
    INSERT INTO missed_requests(from_id, to_id, subject, subject_id, expires_at, expired_at, arrival_seq)
    SELECT from_id, to_id, subject, subject_id, expires_at, expires_at, arrival_seq FROM moved"""
  def archiveExpiredGroup(connection: Connection, id: GroupId, now: Timestamp): IO[Int] =
    connection.run(Update[(GroupId, Timestamp)](archiveExpiredGroupSql).run((id, now)))

  private val archiveCircleSql: String =
    """WITH moved AS (
      DELETE FROM invitations WHERE subject = 'circle' AND subject_id = ?
      RETURNING from_id, to_id, subject, subject_id, expires_at, arrival_seq
    )
    INSERT INTO missed_requests(from_id, to_id, subject, subject_id, expires_at, expired_at, arrival_seq)
    SELECT from_id, to_id, subject, subject_id, expires_at, ?::timestamptz, arrival_seq FROM moved"""
  def archiveCircle(connection: Connection, id: CircleId, now: Timestamp): IO[Int] =
    connection.run(Update[(CircleId, Timestamp)](archiveCircleSql).run((id, now)))

  private val forMemberSql: String =
    """SELECT from_id, to_id, subject, subject_id, expires_at, expired_at FROM missed_requests
    WHERE to_id = ? AND expired_at > ? ORDER BY expired_at DESC, arrival_seq DESC"""
  def forMember(
    connection: Connection,
    me: AccountId,
    cutoff: Timestamp
  ): IO[List[(Invitation, Timestamp)]] =
    connection.run(
      Query[(AccountId, Timestamp), (Row, Timestamp)](forMemberSql)
        .toQuery0((me, cutoff)).to[List]
    )
      .flatMap(_.traverse { case (row, expiredAt) =>
        decodeInvitation(row).map(_ -> expiredAt)
      })

  private val dismissSql: String =
    """DELETE FROM missed_requests WHERE to_id = ? AND from_id = ?
      AND subject = ? AND subject_id IS NOT DISTINCT FROM ?::uuid"""
  def dismiss(connection: Connection, me: AccountId, from: AccountId, subject: InvitationSubject): IO[Int] =
    val (kind, target) = encodeSubject(subject)
    connection.run(
      Update[(AccountId, AccountId, String, Option[UUID])](dismissSql)
        .run((me, from, kind, target))
    )

  private val clearOldSql: String =
    """DELETE FROM missed_requests WHERE expired_at <= ?"""
  def clearOld(connection: Connection, cutoff: Timestamp): IO[Int] =
    connection.run(Update[Timestamp](clearOldSql).run(cutoff))
