package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.utils.WorldAction.{accept, check, lift, present}
import services.world.utils.{AvatarProjection, Vision, Vitals, WorldClock, WorldEdit}

/** 一次采样取得当前格、可见角色和门。 */
final case class GetWorldSightMessage(
  account: AccountId,
  prepare: Set[AccountId] = Set.empty
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, WorldSight]]:
  override def plan(connection: Connection): IO[Either[CommandError, WorldSight]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- check(prepare.isEmpty || prepare.contains(account), CommandError.Invalid("participants", "observer missing"))
      at <- if prepare.isEmpty then lift(WorldEdit.clock)
        else services.world.utils.WorldAction.prepare(connection, edit, prepare)
      state <- lift(edit.view)
      online <- present(state, account)
      avatar = Vitals.settle(online, at, world.rules)
      self = AvatarProjection.self(account, avatar)
      scene <- accept(edit.snapshot.campus.scenes.get(self.avatar.location.scene)
        .toRight(CommandError.NotFound("scene")))
      _ <- check(prepare.isEmpty || WorldClock.open(edit.snapshot, scene.scene),
        CommandError.Conflict(ConflictReason.MaintenanceRequired))
      seen = Vision.visible(scene.grid, self.avatar.location.tile, world.rules.visionRadius)
      people = WorldClock.visiblePeople(state, account, scene.scene, seen)
      nearby = people.keys.toList.sorted.map(peer =>
        AvatarProjection.publicView(peer, Vitals.settle(state.online(peer), at, world.rules)))
      portals = scene.grid.portals.valuesIterator.filter(portal => seen.contains(portal.entrance))
        .map(p => PortalBrief(p.entrance, p.destination.scene)).toList.sortBy(p => (p.entrance.y, p.entrance.x))
      mode = online.agent.fold[BodyMode](BodyMode.Idle)(_.body.mode)
    yield WorldSight(state.revisions(account), self, mode, seen, nearby, portals, at)).value
