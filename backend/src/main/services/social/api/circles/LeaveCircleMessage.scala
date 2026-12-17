package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.*

/** 退出立即撤销历史权限，最后一人离开时按离开、消散顺序记两条公告。 */
final case class LeaveCircleMessage(actor: Actor, circle: CircleId)(
    using runtime: SocialRuntime, world: WorldRuntime, locks: KeyedLocks[ConversationId],
    realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      _ <- EitherT.liftF(connection.hold(runtime.circleTimers.hold(circle)))
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.check(current.members.contains(me), CommandError.Forbidden(ForbiddenReason.NotMember))
      _ <- CircleAccess.check(!CircleRules.reopening(snapshot, current.center),
        CommandError.Conflict(ConflictReason.MaintenanceRequired))
      last = current.members.size == 1 && current.phase != CirclePhase.Dissolved
      // Take all recipient locks before touching the actor or appending the leave notice.
      _ <- if last then
        EitherT.liftF[IO, CommandError, List[Invitation]](InvitationTable.forCircle(connection, circle))
          .flatMap(invites => CircleAccess.lockAccounts(connection, invites.map(_.to).toSet))
        else EitherT.rightT[IO, CommandError](())
      removed <- EitherT.liftF(CircleMemberTable.removeMember(connection, circle, me))
      _ <- CircleAccess.check(removed, CommandError.Forbidden(ForbiddenReason.NotMember))
      remaining = current.copy(members = current.members.filterNot(_ == me))
      mark = Option.when(!last && CircleRules.open(snapshot, current.center))(CircleRules.landmark(remaining)).flatten
      _ <- EitherT(UpdateBodyCircleMessage(circle, mark, leaving = Some(me)).plan(connection))
      _ <- EitherT.liftF(connection.afterCommit(runtime.circleRoutes.update(
        _.updatedWith(me)(_.filterNot(_._1 == circle)))))
      now <- EitherT.liftF(CircleAccess.now)
      _ <- CircleMembership.announce(connection, remaining, s"@${actor.account.handle} 离开了圈子。", now)
      updated <- if last then EitherT(CircleMembership.dissolve(connection, remaining,
        CircleMembership.EndReason.Ordinary, now, info.rules))
        else EitherT.rightT[IO, CommandError](remaining)
      _ <- if last then EitherT(UpdateBodyCircleMessage(circle, None).plan(connection))
        else EitherT.rightT[IO, CommandError](())
      _ <- EitherT(SocialSignals.circle(connection, updated, Set(me)))
    yield ()).value
