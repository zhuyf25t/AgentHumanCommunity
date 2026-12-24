package services.world.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{WorldClock, WorldEdit}

/** 回到校园总图并释放席位。 */
final case class LeaveWorldMessage(
  actor: Actor, request: LeaveWorldRequest,
  pilot: Option[PilotLeaseId]
)(using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, AgentGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    val account = actor.account.id
    (for
      edit <- lift(WorldEdit.open(connection, world))
      gate <- authorize(connection, actor, pilot, request.expected)
      now <- prepare(connection, edit, Set(account))
      state <- lift(edit.view)
      _ <- requireRevision(state, account, request.expected)
      avatar <- present(state, account)
      _ <- controlled(state, account, actor.via, now, world.rules)
      _ <- lift(edit.leave(connection, account, now))
      _ <- lift(edit.renewManualControl(account, now).whenA(WorldClock.open(edit.snapshot, avatar.state.scene)))
      fresh <- updatedGate(connection, gate, account, now)
    yield fresh).value
