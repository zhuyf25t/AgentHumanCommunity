package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, ActorKind}
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{Movement, Occupancy, TerrainGrid, Vision, WorldEdit}

/** 核实并安装一个新的托管行动。 */
final case class SetBodyMessage(
  account: AccountId, body: BodyState, expected: WorldRevision
)(
  using world: WorldRuntime
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val follow = body match
      case BodyState.Follow(peer, handle, _) => Some((peer, handle))
      case _ => None
    val participants = Set(account) ++ follow.map(_._1)
    val next = body match
      case BodyState.Wander(_) => BodyState.Wander()
      case BodyState.SeekCrowd(_) => BodyState.SeekCrowd()
      case BodyState.Follow(peer, handle, _) => BodyState.Follow(peer, handle)
      case other => other
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- follow match
        case None => lift(IO.unit)
        case Some((peer, handle)) =>
          for
            names <- lift(AccountTable.handles(connection, Set(peer)))
            _ <- check(peer != account && names.get(peer).contains(handle), CommandError.NotFound("handle"))
          yield ()
      now <- prepare(connection, edit, participants, lockRows = false)
      state <- lift(edit.view)
      _ <- version(state, account, expected)
      avatar <- present(state, account)
      _ <- controlled(state, account, ActorKind.Agent, now, world.rules)
      scene <- openScene(edit, avatar.state.scene)
      _ <- EitherT(edit.change { (latest, pending) =>
        val occupied = Occupancy.taken(latest, account, scene.scene, pending)
        val atRest = Movement.stop(avatar.state, occupied, scene.grid).copy(movement = MovementState())
        def visible(from: Tile, location: Location): Boolean =
          location.scene == scene.scene &&
            Vision.visible(scene.grid, from, world.rules.visionRadius).contains(location.tile)
        val valid = next match
          case BodyState.Follow(peer, _, _) =>
            latest.online.get(peer).exists { target =>
              visible(avatar.state.position.currentTile, target.state.location) &&
                visible(atRest.position.currentTile, target.state.location)
            }
          case BodyState.GoTo(target) => TerrainGrid.walkable(scene.grid, target)
          case BodyState.Stay(circle) => latest.landmarks.get(circle).exists {
            case CircleLandmark.AnchorOnly(center) => center.scene == scene.scene
            case CircleLandmark.Seekable(center) => center.scene == scene.scene
          }
          case BodyState.Idle | BodyState.Wander(_) | BodyState.SeekCrowd(_) => true
        val updated = OnlineAvatar(atRest, avatar.agent.map(_.copy(body = next)))
        Either.cond(valid, (Map(account -> Some(updated)), ()), CommandError.Invalid("target", "unavailable"))
      })
      _ <- lift(edit.rotate(account))
    yield ()).value
