package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{AvatarProjection, TerrainGrid, WorldEdit}

/** 同区相邻过门。 */
final case class UsePortalMessage(
  actor: Actor, request: UsePortalRequest,
  pilot: Option[PilotLeaseId]
)(using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, SelfStatus]]:
  override def plan(connection: Connection): IO[Either[CommandError, SelfStatus]] =
    val account = actor.account.id
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- authorize(connection, actor, pilot, request.expected)
      now <- prepare(connection, edit, Set(account))
      state <- lift(edit.view)
      _ <- requireRevision(state, account, request.expected)
      avatar <- present(state, account)
      _ <- controlled(state, account, actor.via, now, world.rules)
      scene <- openScene(edit, avatar.state.scene)
      portal <- accept(scene.grid.portals.get(request.entrance)
        .toRight(CommandError.Invalid("entrance", "not a portal")))
      target <- openScene(edit, portal.destination.scene)
      choices = TerrainGrid.arrivals(target, portal.destination.tile)
      landing <- EitherT(edit.reservePortal(account, portal, choices))
      revision <- lift(edit.renewRevision(account))
      next = avatar.state.copy(scene = landing.scene, position = OccupantPosition.Standing(landing.tile),
        movement = MovementState())
      changed = OnlineAvatar(next, avatar.agent.map(a => AgentState(a.hp, a.hpAt, revision)))
      _ <- replace(edit, account, changed)
      _ <- lift(edit.renewManualControl(account, now))
    yield AvatarProjection.self(account, changed)).value
