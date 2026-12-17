package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.realtime.api.{LockAccountMessage, RealtimeRuntime}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.WorldEdit

/** 结算并移出仍在维护片区的一个账号。 */
final case class EvacuateAvatarMessage(zone: ZoneId, account: AccountId)
    (using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- EitherT(LockAccountMessage(account).plan(connection))
      _ <- check(edit.snapshot.status.get(zone).exists {
        case ZoneStatus.Closing(_) => true
        case _ => false
      }, CommandError.Conflict(ConflictReason.MaintenanceRequired))
      _ <- lift(edit.lock(connection, Set(account)))
      state <- lift(edit.view)
      _ <- state.online.get(account).filter(a =>
        edit.snapshot.campus.scenes.get(a.state.scene).exists(_.zoneId == zone)) match
        case None => lift(IO.unit)
        case Some(_) => prepare(connection, edit, Set(account)).flatMap(now =>
          lift(edit.leave(connection, account, now)))
    yield ()).value
