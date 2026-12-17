package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.Handle
import services.identity.tables.AccountTable
import services.profile.objects.{SkinAccess, SkinCatalog, SkinId}
import services.profile.tables.SkinGrantTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** 向一个账号授予一款受限皮肤。 */
final case class GrantSkinMessage(handle: Handle, skinId: SkinId, catalog: SkinCatalog)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val allowed = catalog.entries.exists(e =>
      e.skin.id == skinId && e.access == SkinAccess.Restricted)
    (for
      _ <- EitherT.cond[IO](allowed, (),
        CommandError.Invalid("skinId", "Restricted skin required"): CommandError)
      id <- EitherT.fromOptionF(AccountTable.idByHandle(connection, handle),
        CommandError.NotFound("account"): CommandError)
      found <- EitherT.liftF(AccountTable.lock(connection, id))
      _ <- EitherT.cond[IO](found, (), CommandError.NotFound("account"): CommandError)
      _ <- EitherT.liftF(SkinGrantTable.grant(connection, id, skinId))
    yield ()).value
