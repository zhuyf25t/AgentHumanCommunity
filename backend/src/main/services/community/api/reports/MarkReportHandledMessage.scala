package services.community.api

import cats.effect.IO
import services.community.objects.ReportId
import services.community.tables.ReportTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason, Timestamp}

/** Local administration only. Ambiguous prefixes never mark any row. */
final case class MarkReportHandledMessage(prefix: String)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val parsed =
      if prefix.matches("[0-9a-f]{8}") then Right(None)
      else if prefix.matches("[0-9a-f]{32}") then ReportId.parse(prefix).map(Some(_))
      else Left("Expected 8 or 32 lowercase hexadecimal digits")
    parsed match
      case Left(error) => IO.pure(Left(CommandError.Invalid("prefix", error)))
      case Right(expected) =>
        for
          now <- IO.realTimeInstant.map(Timestamp.fromInstant)
          key = expected.fold(prefix)(ReportId.compact)
          ids <- ReportTable.pendingIds(connection, key, now.plusSeconds(-30L * 86400))
          result <- ids match
            case id :: Nil if expected.forall(_ == id) =>
              IO.realTimeInstant.map(Timestamp.fromInstant).flatMap { at =>
                ReportTable.markHandled(connection, id, at)
                  .map(changed => Either.cond(changed, (), CommandError.NotFound("report")))
              }
            case _ :: _ :: _ => IO.pure(Left(CommandError.Conflict(ConflictReason.AmbiguousReport)))
            case _ => IO.pure(Left(CommandError.NotFound("report")))
        yield result
