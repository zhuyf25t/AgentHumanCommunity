package services.world.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, ActorKind}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.{AvatarProjection, Vitals, WorldClock, WorldEdit, WorldRecords}

/** 保存控制权并终止原操控者的动作。 */
final case class CommitDelegationMessage(
  account: AccountId, choice: ControlChoice, expected: AvatarRevision
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      now <- prepare(connection, edit, Set(account))
      state <- lift(edit.view)
      _ <- requireRevision(state, account, expected)
      _ <- check(state.manualUntil.get(account).forall(now.isBefore),
        CommandError.Conflict(ConflictReason.StaleWorld))
      _ <- check(state.online.get(account).forall(a => WorldClock.open(edit.snapshot, a.state.scene)),
        CommandError.Conflict(ConflictReason.MaintenanceRequired))
      record <- lift(WorldRecords.initialize(connection, account, now, world.rules))
      _ <- check(choice != ControlChoice.Take20 || record.delegation == ActorKind.Agent,
        CommandError.Invalid("choice", "agent delegation required"))
      preferred = choice match
        case ControlChoice.Human => ActorKind.Human
        case ControlChoice.Agent | ControlChoice.Take20 => ActorKind.Agent
      temporary = choice == ControlChoice.Take20
      changed = preferred != record.delegation || temporary != state.manualUntil.contains(account)
      _ <-
        if !changed then
          lift(edit.renewManualControl(account, now).whenA(temporary))
        else for
          _ <- lift(AvatarTable.setDelegation(connection, account, preferred).whenA(preferred != record.delegation))
          _ <- lift(edit.setManualUntil(account, Option.when(temporary)(now.plusSeconds(20L))))
          toAgent = preferred == ActorKind.Agent && !temporary
          _ <- state.online.get(account) match
            case None => lift(edit.renewRevision(account).void)
            case Some(_) if toAgent && !WorldClock.active(state, account, now, world.rules) =>
              lift(edit.leave(connection, account, now))
            case Some(avatar) =>
              for
                _ <- lift(WorldRecords.save(connection, account, AvatarProjection.record(avatar, record)))
                revision <- lift(edit.renewRevision(account))
                restored = Vitals.restore(record, now, world.rules)
                agent = Option.when(toAgent)(AgentState(restored.hp, restored.hpAt, revision))
                _ <- stopped(edit, account, agent)
              yield ()
        yield ()
    yield ()).value
