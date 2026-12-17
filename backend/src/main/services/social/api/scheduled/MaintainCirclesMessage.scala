package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.CircleTable
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, ArtRuntime, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.{GetWorldInfoMessage, UpdateBodyCircleMessage, WorldRuntime}
import services.world.objects.{CircleLandmark, GameRules, ZoneStatus}

/** 管理任务一次只锁一个圈。暂停保留名单，失效走正常消散路径，恢复返回待安装地标。 */
final case class MaintainCirclesMessage(circle: CircleId, action: CircleMaintenance)(
    using art: ArtRuntime, runtime: SocialRuntime, realtime: RealtimeRuntime,
    world: WorldRuntime, locks: KeyedLocks[ConversationId], tx: Transactions
) extends APIMessage[Either[CommandError, Option[CircleLandmark]]]:
  private val maintenance: CommandError = CommandError.Conflict(ConflictReason.MaintenanceRequired)

  override def plan(connection: Connection): IO[Either[CommandError, Option[CircleLandmark]]] =
    (for
      snapshot <- EitherT.liftF[IO, CommandError, ArtSnapshot](art.pin(connection))
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- EitherT.liftF(connection.hold(runtime.circleTimers.hold(circle)))
      locked <- EitherT.liftF(CircleTable.lock(connection, circle))
      result <- locked.filterNot(_.phase == CirclePhase.Dissolved) match
        case None => EitherT.rightT[IO, CommandError](Option.empty[CircleLandmark])
        case Some(current) => maintain(connection, current, snapshot, info.rules)
    yield result).value

  private def maintain(connection: Connection, current: Circle, snapshot: ArtSnapshot, rules: GameRules)
      : EitherT[IO, CommandError, Option[CircleLandmark]] =
    val scene = current.center.scene
    val zone = snapshot.campus.scenes.get(scene).map(_.zoneId)
    val status = zone.flatMap(snapshot.status.get)
    def recovering(at: Timestamp): Boolean =
      zone.flatMap(snapshot.reopening.get).contains(at) &&
        status.exists {
          case ZoneStatus.Closed(_) => true
          case ZoneStatus.Open | ZoneStatus.Closing(_) => false
        }
    action match
      case CircleMaintenance.Pause(since) =>
        for
          _ <- CircleAccess.check(status.contains(ZoneStatus.Closing(since)) || recovering(since), maintenance)
          _ <- EitherT.liftF(CircleTable.pause(connection, circle, since))
        yield None
      case CircleMaintenance.Reconcile(original) =>
        for
          _ <- CircleAccess.check(snapshot.pendingCampus.flatMap(_.get(scene)).contains(original), maintenance)
          _ <- if CircleRules.validCenter(snapshot, current.center, original) then
            EitherT.rightT[IO, CommandError](())
          else archive(connection, current, rules)
        yield None
      case CircleMaintenance.Resume(at) =>
        for
          _ <- CircleAccess.check(recovering(at) && snapshot.pendingCampus.isEmpty &&
            zone.exists(z => CircleRules.validCenter(snapshot, current.center, z)), maintenance)
          paused <- EitherT.liftF(CircleTable.pausedAt(connection, circle))
          _ <- CircleAccess.check(!paused.exists(at.isBefore), maintenance)
          latest <- EitherT.liftF(CircleMembership.lastActivity(connection, current))
          _ <- EitherT.liftF(CircleTable.resume(connection, circle, at, latest))
          _ <- EitherT.liftF(paused.traverse_(since => shiftTimers(connection, since, at)))
        yield CircleRules.landmark(current)

  private def archive(connection: Connection, current: Circle, rules: GameRules)
      : EitherT[IO, CommandError, Unit] =
    for
      now <- EitherT.liftF[IO, CommandError, Timestamp](CircleAccess.now)
      ended <- EitherT(CircleMembership.dissolve(connection, current,
        CircleMembership.EndReason.InvalidScene, now, rules))
      _ <- EitherT(UpdateBodyCircleMessage(circle, None).plan(connection))
      _ <- EitherT(SocialSignals.circle(connection, ended, Set.empty))
    yield ()

  private def shiftTimers(connection: Connection, since: Timestamp, at: Timestamp): IO[Unit] =
    val delay = at.toInstant.toEpochMilli - since.toInstant.toEpochMilli
    def shift(values: Map[CircleId, Timestamp]): Map[CircleId, Timestamp] =
      values.updatedWith(circle)(_.map(_.plusMillis(delay)))
    connection.afterCommit(runtime.scattered.update(shift) *> runtime.vacant.update(shift))
