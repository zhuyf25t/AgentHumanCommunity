package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.realtime.api.{PublishRealtimeMessage, RealtimeRuntime}
import services.realtime.objects.BusItem
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.{AvatarProjection, Vitals, WorldEdit, WorldRecords}

/** 让主动社交与扣费共用一次提交。 */
final case class SpendMpMessage(
  account: AccountId, cost: Mp, scope: SpendingScope
)(using world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- EitherT(CheckSocialMessage(account, Set(account)).plan(connection))
      at <- lift(edit.now)
      state <- lift(edit.view)
      avatar = state.online.get(account)
      _ <- check(avatar.isDefined || scope == SpendingScope.AtlasAllowed,
        CommandError.Conflict(ConflictReason.NotInWorld))
      stored <- lift(avatar match
        case Some(_) => WorldRecords.required(connection, account)
        case None => WorldRecords.initialize(connection, account, at, world.rules))
      record = avatar.fold(Vitals.restore(stored, at, world.rules))(a => AvatarProjection.record(a, stored))
      remaining <- accept(Vitals.spend(record.mp, cost))
      _ <- lift(AvatarTable.saveVitals(connection, account, remaining, record.mpAt, record.hp, record.hpAt))
      _ <- avatar match
        case Some(a) => replace(edit, account, a.copy(state = a.state.copy(mp = remaining)))
        case None => lift(IO.unit)
      _ <- lift(connection.afterCommit(tx.live(PublishRealtimeMessage(BusItem.SelfChanged(account))).void))
    yield ()).value
