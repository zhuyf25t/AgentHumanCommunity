package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.Location
import services.world.utils.WorldEdit

/** 只查指定账号的位置。一次读出同一时刻的双方，在总图的账号没有位置。 */
final case class GetAvatarLocationsMessage(accounts: Set[AccountId])(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Map[AccountId, Location]]]:
  override def plan(connection: Connection): IO[Either[CommandError, Map[AccountId, Location]]] =
    for
      edit <- WorldEdit.open(connection, world)
      state <- edit.view
    yield Right(accounts.iterator.flatMap { id =>
      state.online.get(id).map(avatar => id -> avatar.state.location)
    }.toMap)
