package services.profile.api

import cats.effect.IO
import cats.syntax.all.*
import services.profile.objects.{SkinAccess, SkinCatalog, SkinDefinition, SkinId}
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}

/** 恢复失去穿戴资格的名片。 */
private[services] final case class ReconcileSkinsMessage(
  catalog: SkinCatalog, targets: Set[SkinId]
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val confirmed = catalog.entries.collect {
      case SkinDefinition(skin, SkinAccess.Restricted)
          if targets.contains(skin.id) && skin.id != SkinId.default => skin.id
    }
    if confirmed.toSet != targets then
      IO.pure(Left(CommandError.Conflict(ConflictReason.MaintenanceRequired)))
    else
      confirmed.traverse_(id => PlayerCardTable.resetUnlicensed(connection, id))
        .as(Right(()): Either[CommandError, Unit])
