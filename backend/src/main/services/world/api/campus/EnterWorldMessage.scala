package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.{Vitals, WorldEdit, WorldRecords}

/** 从总图付费进入一个片区。 */
final case class EnterWorldMessage(
  actor: Actor, request: EnterWorldRequest,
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
      _ <- controlled(state, account, actor.via, now, world.rules)
      _ <- check(!state.online.contains(account), CommandError.Conflict(ConflictReason.InZone))
      zone <- accept(edit.snapshot.campus.zones.find(_.id == request.zoneId).toRight(CommandError.NotFound("zone")))
      _ <- check(edit.snapshot.status.get(zone.id).exists(_.isOpen),
        CommandError.Conflict(ConflictReason.MaintenanceRequired))
      outdoor <- openScene(edit, zone.outdoor)
      stored <- lift(WorldRecords.initialize(connection, account, now, world.rules))
      restored = Vitals.restore(stored, now, world.rules)
      remaining <- accept(Vitals.spend(restored.mp, world.rules.entryCost))
      choices = outdoor.reachable.iterator.map(tile => Location(zone.outdoor, tile)).toVector
      location <- EitherT(edit.reserveEntry(account, zone, choices))
      _ <- lift(AvatarTable.saveVitals(connection, account, remaining, restored.mpAt, restored.hp, restored.hpAt))
      revision <- lift(edit.renewRevision(account))
      avatar = AvatarState(location.scene, OccupantPosition.Standing(location.tile), Facing.S,
        remaining, restored.mpAt, socialCooldownUntil = restored.socialCooldownUntil)
      agent = Option.when(actor.via == ActorKind.Agent)(AgentState(restored.hp, restored.hpAt, revision))
      _ <- replace(edit, account, OnlineAvatar(avatar, agent))
      _ <- lift(edit.renewManualControl(account, now))
      fresh <- updatedGate(connection, gate, account, now)
    yield fresh).value
