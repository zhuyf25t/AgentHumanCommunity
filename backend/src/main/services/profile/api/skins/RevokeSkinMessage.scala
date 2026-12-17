package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.Handle
import services.identity.tables.AccountTable
import services.profile.objects.{SkinAccess, SkinCatalog, SkinId}
import services.profile.tables.{PlayerCardTable, SkinGrantTable}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** 撤销单项授权，必要时一并恢复默认皮肤。 */
final case class RevokeSkinMessage(handle: Handle, skinId: SkinId, catalog: SkinCatalog)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      entry <- EitherT.fromOption[IO](catalog.entries.find(_.skin.id == skinId),
        CommandError.Invalid("skinId", "Unknown skin"): CommandError)
      id <- EitherT.fromOptionF(AccountTable.idByHandle(connection, handle),
        CommandError.NotFound("account"): CommandError)
      found <- EitherT.liftF(AccountTable.lock(connection, id))
      _ <- EitherT.cond[IO](found, (), CommandError.NotFound("account"): CommandError)
      removed <- EitherT.liftF(SkinGrantTable.revoke(connection, id, skinId))
      reset = entry.access match
        case SkinAccess.Restricted => true
        case SkinAccess.Retired    => removed
        case SkinAccess.Public     => false
      _ <- EitherT.liftF(PlayerCardTable.resetSkinIfWorn(connection, id, skinId)
        .whenA(reset))
    yield ()).value
