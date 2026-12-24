package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{AvatarProjection, Occupancy, TerrainGrid, Vitals, WorldEdit, WorldRecords}

/** 穿越到当前场景的可走格。 */
final case class TeleportMessage(
  actor: Actor, expected: AvatarRevision, target: Tile,
  pilot: PilotLeaseId
)(using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, SelfStatus]]:
  override def plan(connection: Connection): IO[Either[CommandError, SelfStatus]] =
    val account = actor.account.id
    (for
      _ <- check(actor.via == ActorKind.Human, CommandError.Forbidden(ForbiddenReason.HumanOnly))
      edit <- lift(WorldEdit.open(connection, world))
      _ <- authorize(connection, actor, Some(pilot), expected)
      now <- prepare(connection, edit, Set(account))
      state <- lift(edit.view)
      _ <- requireRevision(state, account, expected)
      avatar <- present(state, account)
      _ <- controlled(state, account, actor.via, now, world.rules)
      scene <- openScene(edit, avatar.state.scene)
      _ <- check(TerrainGrid.walkable(scene.grid, target), CommandError.Invalid("target", "blocked"))
      cost = Vitals.teleportCost(avatar.state.position.currentTile, target, world.rules)
      balance <- accept(Vitals.spend(avatar.state.mp, cost))
      changed <- EitherT(edit.change { (latest, pending) =>
        val taken = Occupancy.taken(latest, account, scene.scene, pending)
        Occupancy.nearestFree(scene.grid, target, taken).toRight(CommandError.Invalid("target", "occupied")).map { tile =>
          val next = avatar.state.copy(position = OccupantPosition.Standing(tile), mp = balance,
            movement = MovementState())
          val updated = OnlineAvatar(next, avatar.agent.map(_.copy(body = BodyState.Idle)))
          (Map(account -> Some(updated)), updated)
        }
      })
      previous <- lift(WorldRecords.required(connection, account))
      _ <- lift(WorldRecords.save(connection, account, AvatarProjection.record(changed, previous)))
      _ <- lift(edit.renewRevision(account))
      _ <- lift(edit.renewManualControl(account, now))
    yield AvatarProjection.self(account, changed)).value
