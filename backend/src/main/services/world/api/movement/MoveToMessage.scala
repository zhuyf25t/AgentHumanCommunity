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
import services.world.utils.{Movement, Occupancy, Vision, WorldEdit}

/** 在视野内接续一条新路线。 */
final case class MoveToMessage(
  actor: Actor, expected: AvatarRevision, target: Tile,
  pilot: PilotLeaseId
)(using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, MoveTicket]]:
  override def plan(connection: Connection): IO[Either[CommandError, MoveTicket]] =
    val account = actor.account.id
    (for
      _ <- check(actor.via == ActorKind.Human, CommandError.Forbidden(ForbiddenReason.HumanOnly))
      edit <- lift(WorldEdit.open(connection, world))
      _ <- authorize(connection, actor, Some(pilot), expected)
      now <- prepare(connection, edit, Set(account), lockRows = false)
      state <- lift(edit.view)
      _ <- requireRevision(state, account, expected)
      avatar <- present(state, account)
      _ <- controlled(state, account, actor.via, now, world.rules)
      scene <- openScene(edit, avatar.state.scene)
      seen = Vision.visible(scene.grid, avatar.state.position.currentTile, world.rules.visionRadius)
      ticket <- EitherT(edit.change { (latest, pending) =>
        val a = avatar.state
        val taken = Occupancy.taken(latest, account, scene.scene, pending)
        Movement.route(a, target, seen, taken, scene.grid, world.rules).map { path =>
          val next = Movement.follow(a, target, path, now, world.rules, taken, scene.grid)
          val updated = OnlineAvatar(next, avatar.agent.map(_.copy(body = BodyState.Idle)))
          val start = a.movement.stride.fold(now)(_.arriveAt)
          val arrival = start.plusMillis(Movement.stepMillis(world.rules) * path.length)
          (Map(account -> Some(updated)), MoveTicket(path.length, arrival))
        }
      })
      _ <- lift(edit.renewRevision(account))
      _ <- lift(edit.renewManualControl(account, now))
    yield ticket).value
