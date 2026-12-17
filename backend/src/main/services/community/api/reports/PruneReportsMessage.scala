package services.community.api

import cats.effect.IO
import services.community.tables.ReportTable
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, Timestamp}

/** The hourly job deletes evidence by submission time, regardless of handling status. */
final case class PruneReportsMessage()
    extends NoRequestMessage[Either[CommandError, Int]]:
  override def plan(connection: Connection): IO[Either[CommandError, Int]] =
    for
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      count <- ReportTable.prune(connection, now.plusSeconds(-30L * 86400))
    yield Right(count)
