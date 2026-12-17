package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.{WorldClock, WorldEdit}

/** 复核主动社交冷却与参与者位置。 */
final case class CheckSocialMessage(
  account: AccountId,
  participants: Set[AccountId] = Set.empty
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- check(participants.isEmpty || participants.contains(account),
        CommandError.Invalid("participants", "initiator missing"))
      now <- if participants.isEmpty then lift(WorldEdit.clock)
        else prepare(connection, edit, participants)
      state <- lift(edit.view)
      _ <- check(participants.forall(id => state.online.get(id).forall(a =>
        WorldClock.open(edit.snapshot, a.state.scene))), CommandError.Conflict(ConflictReason.MaintenanceRequired))
      cooldown <- state.online.get(account) match
        case Some(avatar) => lift(IO.pure(avatar.state.socialCooldownUntil))
        case None => lift(AvatarTable.cooldown(connection, account))
      _ <- cooldown.filter(now.isBefore) match
        case None => lift(IO.unit)
        case Some(until) => accept(Left(CommandError.Cooldown(until)))
    yield ()).value
