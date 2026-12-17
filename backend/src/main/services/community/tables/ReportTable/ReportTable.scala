package services.community.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import doobie.implicits.*
import doobie.postgres.implicits.*
import java.time.OffsetDateTime
import services.community.objects.{GlobalText, Report, ReportId}
import services.identity.objects.{AccountId, Handle}
import services.system.api.Connection
import services.system.objects.Timestamp

object ReportTable:
  private type StoredReport = (
    ReportId, Option[AccountId], AccountId, String, String,
    Option[String], String, OffsetDateTime, Option[OffsetDateTime]
  )

  private def decodeReport(
      id: ReportId, reporter: Option[AccountId], target: AccountId, handle: String,
      kind: String, excerpt: Option[String], reason: String,
      createdAt: OffsetDateTime, handledAt: Option[OffsetDateTime]
  ): Either[String, Report] =
    for
      name <- Handle.parse(handle)
      evidence <- (kind, excerpt) match
        case ("player", None)          => Right(None)
        case ("globalChat", Some(raw)) => GlobalText.fromStored(raw).map(Some(_))
        case _                         => Left("Inconsistent report evidence")
    yield Report(id, reporter, target, name, evidence, reason,
      Timestamp.fromInstant(createdAt.toInstant), handledAt.map(t => Timestamp.fromInstant(t.toInstant)))

  private val countSinceSql: String =
    """SELECT count(*)::int FROM reports
       WHERE reporter_id = ? AND created_at > ?"""

  def countSince(connection: Connection, reporter: AccountId, since: Timestamp): IO[Int] =
    connection.run(Query[(AccountId, Timestamp), Int](countSinceSql).unique((reporter, since)))

  private val insertSql: String =
    """INSERT INTO reports (
         id, reporter_id, target_id, target_handle, kind, excerpt, reason, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"""

  def insert(connection: Connection, report: Report): IO[Unit] =
    report.reporter match
      case Some(owner) if report.handledAt.isEmpty =>
        val kind = if report.excerpt.isDefined then "globalChat" else "player"
        val insert = Update[(ReportId, AccountId, AccountId, Handle, String,
          Option[GlobalText], String, Timestamp)](insertSql)
        connection.run(insert.run((report.id, owner, report.target, report.handle, kind,
          report.excerpt, report.reason, report.createdAt))).flatMap { count =>
          IO.raiseUnless(count == 1)(new IllegalStateException("Report was not inserted"))
        }
      case _ => IO.raiseError(new IllegalArgumentException("Expected a new report with a reporter"))

  private val recentSql: String =
    """SELECT id, reporter_id, target_id, target_handle, kind, excerpt,
              reason, created_at, handled_at
       FROM reports
       WHERE created_at > ? AND (?::boolean OR handled_at IS NULL)
       ORDER BY created_at DESC, id LIMIT 200"""

  def recent(connection: Connection, since: Timestamp, includeHandled: Boolean): IO[List[Report]] =
    connection.run(Query[(Timestamp, Boolean), StoredReport](recentSql)
      .to[List]((since, includeHandled))).flatMap { rows =>
      IO.fromEither(rows.traverse(decodeReport.tupled).leftMap(new IllegalStateException(_)))
    }

  private val pendingIdsSql: String =
    """SELECT id FROM reports
       WHERE replace(id::text, '-', '') LIKE (?::text || '%')
         AND created_at > ? AND handled_at IS NULL
       ORDER BY id LIMIT 2 FOR UPDATE"""

  def pendingIds(connection: Connection, prefix: String, since: Timestamp): IO[List[ReportId]] =
    connection.run(Query[(String, Timestamp), ReportId](pendingIdsSql).to[List]((prefix, since)))

  private val markHandledSql: String =
    "UPDATE reports SET handled_at = ? WHERE id = ? AND handled_at IS NULL"

  def markHandled(connection: Connection, id: ReportId, at: Timestamp): IO[Boolean] =
    connection.run(Update[(Timestamp, ReportId)](markHandledSql).run((at, id))).map(_ == 1)

  private val pruneSql: String = "DELETE FROM reports WHERE created_at < ?"

  def prune(connection: Connection, before: Timestamp): IO[Int] =
    connection.run(Update[Timestamp](pruneSql).run(before))
