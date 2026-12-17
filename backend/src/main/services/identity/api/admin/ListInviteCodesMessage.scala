package services.identity.api

import cats.effect.IO
import services.identity.objects.InviteCodeRecord
import services.identity.tables.InviteCodeTable
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** Include exhausted and stopped records in the local administrative listing. */
final case class ListInviteCodesMessage()
    extends NoRequestMessage[Either[CommandError, List[InviteCodeRecord]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[InviteCodeRecord]]] =
    InviteCodeTable.list(connection).map(Right(_))
