package services.identity.api

import cats.effect.IO
import services.identity.tables.{HumanSessionTable, PairingCodeTable}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** Scheduled cleanup. Authentication also checks expiry between runs. */
final case class PruneExpiredCredentialsMessage()
    extends NoRequestMessage[Either[CommandError, Int]]:
  override def plan(connection: Connection): IO[Either[CommandError, Int]] =
    for
      sessions <- HumanSessionTable.pruneExpired(connection)
      codes <- PairingCodeTable.pruneExpired(connection)
    yield Right(sessions + codes)
