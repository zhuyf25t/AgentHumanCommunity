package services.profile.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.profile.objects.Skin
import services.profile.tables.SkinGrantTable
import services.profile.utils.SkinPolicy
import services.system.api.{ArtRuntime, Connection, NoRequestMessage}
import services.system.objects.CommandError

/** 查询可选皮肤和系列。 */
final case class ListSkinsMessage(account: AccountId)
    (using art: ArtRuntime)
    extends NoRequestMessage[Either[CommandError, List[Skin]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Skin]]] =
    for
      release <- art.pin(connection)
      grants <- SkinGrantTable.granted(connection, account)
    yield Right(release.skins.entries.collect {
      case item if SkinPolicy.selectable(item, grants) => item.skin
    })
