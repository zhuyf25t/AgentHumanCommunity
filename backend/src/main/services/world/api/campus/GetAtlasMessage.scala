package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.{Vitals, WorldEdit}

/** 只在总图查询各区占用。 */
final case class GetAtlasMessage(actor: Actor)
    (using world: WorldRuntime, realtime: RealtimeRuntime)
    extends NoRequestMessage[Either[CommandError, AtlasSnapshot]]:
  override def plan(connection: Connection): IO[Either[CommandError, AtlasSnapshot]] =
    val account = actor.account.id
    (for
      edit <- lift(WorldEdit.open(connection, world))
      gate <- EitherT(GateMessage(account).plan(connection))
      _ <- check(actor.via == ActorKind.Human || gate.blockers.isEmpty, CommandError.Paused(gate.blockers))
      state <- lift(edit.view)
      _ <- check(!state.online.contains(account), CommandError.Conflict(ConflictReason.InZone))
      at <- lift(WorldEdit.clock)
      record <- lift(AvatarTable.find(connection, account))
      mp = record.fold(world.rules.mpMax)(r => Vitals.regenMp(r.mp, r.mpAt, at, world.rules)._1)
      campus = edit.snapshot.campus
      counts = state.online.values.toList.groupMapReduce(a => campus.scenes(a.state.scene).zoneId)(_ => 1)(_ + _)
      zones = campus.zones.map(z => ZoneCount(z.id, z.name, counts.getOrElse(z.id, 0),
        z.capacity, edit.snapshot.status.get(z.id).exists(_.isOpen)))
    yield AtlasSnapshot(at, state.revisions(account), mp, zones)).value
