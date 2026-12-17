package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.chat.tables.ConversationTable
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetAvatarsMessage, GetWorldInfoMessage, UpdateBodyCircleMessage, WorldRuntime}
import services.world.objects.{GameRules, Location}

/** 同一快照先接纳实到者，再结算圈阶段。只返回引导候选，释放圈锁后由调度逐人复核。 */
private[social] final case class SweepCircleMessage(circle: CircleId)(
    using runtime: SocialRuntime, world: WorldRuntime, locks: KeyedLocks[ConversationId],
    realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, List[CircleGuidance]]]:
  private val skipped = EitherT.rightT[IO, CommandError](List.empty[CircleGuidance])

  override def plan(connection: Connection): IO[Either[CommandError, List[CircleGuidance]]] =
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- EitherT.liftF(connection.hold(runtime.circleTimers.hold(circle)))
      locked <- EitherT.liftF(CircleTable.lock(connection, circle))
      result <- locked match
        case Some(current) if current.phase != CirclePhase.Dissolved && CircleRules.open(snapshot, current.center) =>
          sweep(connection, current, info.rules)
        case _ => skipped
    yield result).value

  private def sweep(connection: Connection, current: Circle, rules: GameRules)
      : EitherT[IO, CommandError, List[CircleGuidance]] =
    for
      before <- EitherT.liftF[IO, CommandError, List[PendingArrival]](CircleArrivalTable.forCircle(connection, circle))
      invites <- EitherT.liftF(InvitationTable.forCircle(connection, circle))
      accounts = before.flatMap(p => List(p.sender, p.recipient)).toSet ++ invites.map(_.to)
      _ <- CircleAccess.lockAccounts(connection, accounts)
      waiting <- EitherT.liftF(CircleArrivalTable.forCircle(connection, circle))
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      locations = avatars.map(a => a.accountId -> a.location).toMap
      now <- EitherT.liftF(CircleAccess.now)
      processed <- waiting.foldLeftM((current, List.empty[CircleGuidance])) {
        case ((latest, guidance), arrival) =>
          admit(connection, latest, arrival, locations.get(arrival.recipient), now, rules)
            .map { case (updated, next) => (updated, next.toList ++ guidance) }
      }
      fresh <- EitherT.fromOptionF(CircleTable.get(connection, circle),
        CommandError.NotFound("circle"): CommandError)
      present = fresh.members.distinct.count(id => CircleRules.inside(fresh.center, locations.get(id), rules))
      updated <- advance(connection, fresh, present, now, rules)
      _ <- if current != updated then
        for
          _ <- EitherT(UpdateBodyCircleMessage(circle, CircleRules.landmark(updated)).plan(connection))
          _ <- EitherT(SocialSignals.circle(connection, updated, Set.empty))
        yield ()
      else EitherT.rightT[IO, CommandError](())
    yield if updated.phase == CirclePhase.Dissolved then List.empty else processed._2.reverse

  private def admit(connection: Connection, current: Circle, arrival: PendingArrival,
      here: Option[Location], now: Timestamp, rules: GameRules)
      : EitherT[IO, CommandError, (Circle, Option[CircleGuidance])] =
    val me = arrival.recipient
    val agent = arrival.acceptedBy == ActorKind.Agent
    val unchanged = (current, Option.empty[CircleGuidance])
    for
      blocked <- EitherT.liftF[IO, CommandError, Boolean](BlockTable.blocked(connection, me, arrival.sender))
      result <- if blocked || current.members.contains(me) then
        EitherT.liftF[IO, CommandError, Boolean](CircleArrivalTable.consumeArrival(connection, circle, me))
          .semiflatMap(_ => connection.afterCommit(runtime.circleRoutes.update(
            _.updatedWith(me)(_.filterNot(_._1 == circle)))).as(unchanged))
      else if !CircleRules.inside(current.center, here, rules) then
        EitherT.rightT[IO, CommandError]((current, Option.when[CircleGuidance](agent)(CircleGuidance.Approaching(me))))
      else
        EitherT.liftF[IO, CommandError, Boolean](CircleArrivalTable.consumeArrival(connection, circle, me))
          .flatMap { consumed =>
            if !consumed then EitherT.rightT[IO, CommandError](unchanged)
            else EitherT(CircleMembership.enter(connection, current, me, now, rules)).map { entered =>
              (entered, Option.when[CircleGuidance](agent)(CircleGuidance.Joined(me)))
            }
          }
    yield result

  private def advance(connection: Connection, current: Circle, present: Int, now: Timestamp,
      rules: GameRules): EitherT[IO, CommandError, Circle] =
    def start(times: Map[CircleId, Timestamp], active: Boolean): Option[Timestamp] =
      Option.when(active)(times.getOrElse(circle, now))

    for
      scattered <- EitherT.liftF[IO, CommandError, Map[CircleId, Timestamp]](runtime.scattered.get)
      vacant <- EitherT.liftF(runtime.vacant.get)
      forming = current.phase match
        case CirclePhase.Forming(_) => true
        case _ => false
      settled = current.phase match
        case CirclePhase.Settled(_) => true
        case _ => false
      scatteredSince = start(scattered, forming && present < 2)
      vacantSince = start(vacant, settled && present == 0)
      last <- if settled then activity(connection, current, now, rules)
        else EitherT.rightT[IO, CommandError](now)
      next = CircleRules.advance(current.phase, present, now, scatteredSince, vacantSince, last, rules)
      result <- next match
        case CirclePhase.Dissolved =>
          val reason =
            if !settled then CircleMembership.EndReason.Ordinary
            else if !now.isBefore(last.plusSeconds(rules.settledIdleExpireHours * 3600L)) then
              CircleMembership.EndReason.Silent
            else CircleMembership.EndReason.Vacant
          EitherT(CircleMembership.dissolve(connection, current, reason, now, rules))
        case CirclePhase.Settled(Openness.Closed) if forming =>
          for
            _ <- EitherT.liftF[IO, CommandError, Unit](CircleTable.setPhase(connection, circle, next))
            _ <- CircleMembership.announce(connection, current, "圈子已凝固，当前不开放。", now)
            _ <- EitherT.liftF(saveTimers(connection, None, None))
          yield current.copy(phase = next)
        case _ =>
          EitherT.liftF[IO, CommandError, Unit](saveTimers(connection, scatteredSince, vacantSince))
            .map(_ => current)
    yield result

  private def activity(connection: Connection, current: Circle, now: Timestamp, rules: GameRules)
      : EitherT[IO, CommandError, Timestamp] =
    val earliest = math.min(GameRules.scatteredExpireSec.toLong, rules.settledIdleExpireHours * 3600L)
    for
      first <- EitherT.liftF[IO, CommandError, Timestamp](CircleMembership.lastActivity(connection, current))
      result <- if now.isBefore(first.plusSeconds(earliest)) then EitherT.rightT[IO, CommandError](first)
      else
        for
          exists <- EitherT.liftF[IO, CommandError, Boolean](ConversationTable.lock(connection, current.conversation))
          _ <- CircleAccess.check(exists, CommandError.NotFound("conversation"))
          rechecked <- EitherT.liftF(CircleMembership.lastActivity(connection, current))
        yield rechecked
    yield result

  private def saveTimers(connection: Connection, scattered: Option[Timestamp], vacant: Option[Timestamp]): IO[Unit] =
    connection.afterCommit(
      runtime.scattered.update(_.updatedWith(circle)(_ => scattered)) *>
      runtime.vacant.update(_.updatedWith(circle)(_ => vacant))
    )
