package services.community.api

import cats.effect.IO
import services.community.objects.Report
import services.community.tables.ReportTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}

/** Local moderation queue. The table enforces the exclusive cutoff and 200-row limit. */
final case class ListReportsMessage(includeHandled: Boolean)
    extends APIMessage[Either[CommandError, List[Report]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Report]]] =
    for
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      reports <- ReportTable.recent(connection, now.plusSeconds(-30L * 86400), includeHandled)
    yield Right(reports)
