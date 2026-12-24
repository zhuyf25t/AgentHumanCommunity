package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.Location
import services.world.utils.{Vision, WorldEdit}

/** 返回能看见这个位置的在场账号。是否收到某条业务通知，还取决于该通知的受众。 */
final case class GetObserversMessage(location: Location)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Set[AccountId]]]:
  override def plan(connection: Connection): IO[Either[CommandError, Set[AccountId]]] =
    for
      edit <- WorldEdit.open(connection, world)
      state <- edit.view
    yield Right(edit.snapshot.campus.scenes.get(location.scene).fold(Set.empty[AccountId]) { scene =>
      Vision.observers(state, scene, location.tile, world.rules.visionRadius)
    })
