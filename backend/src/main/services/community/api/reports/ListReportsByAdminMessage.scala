package services.community.api

import cats.effect.IO
import services.community.objects.Report
import services.community.tables.ReportTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Return up to 200 reports, newest first. Pending reports have no age limit. */
final case class ListReportsByAdminMessage(includeHandled: Boolean)
    extends APIMessage[Either[CommandError, List[Report]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Report]]] =
    ReportTable.recent(connection, includeHandled).map(Right(_))
