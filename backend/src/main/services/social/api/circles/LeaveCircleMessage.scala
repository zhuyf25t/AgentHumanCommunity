package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.*

/** 退出立即撤销历史权限，最后一人离开时按离开、消散顺序记两条公告。 */
final case class LeaveCircleMessage(actor: Actor, circle: CircleId)(
    using world: WorldRuntime, locks: KeyedLocks[ConversationId],
    realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    (for
      snapshot <- EitherT.liftF[IO, CommandError, ArtSnapshot](world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.check(current.members.contains(me), CommandError.Forbidden(ForbiddenReason.NotMember))
      _ <- CircleAccess.requireOpen(snapshot, current.center)
      last = current.members.size == 1 && current.phase != CirclePhase.Dissolved
      removed <- EitherT.liftF(CircleMemberTable.removeMember(connection, circle, me))
      _ <- CircleAccess.check(removed, CommandError.Forbidden(ForbiddenReason.NotMember))
      remaining = current.copy(members = current.members.filterNot(_ == me))
      mark = Option.when(!last && CircleRules.open(snapshot, current.center))(CircleRules.landmark(remaining)).flatten
      _ <- EitherT(UpdateBodyCircleMessage(circle, mark, leaving = Some(me)).plan(connection))
      now <- EitherT.liftF(CircleAccess.now)
      _ <- CircleMembership.announce(connection, remaining, s"@${actor.account.handle} 离开了圈子。", now)
      updated <- if last then EitherT(CircleMembership.dissolve(connection, remaining,
        CircleRules.EndReason.Ordinary, now, world.gameRules))
        else EitherT.rightT[IO, CommandError](remaining)
      _ <- EitherT(SocialSignals.circle(connection, updated, Set(me)))
    yield ()).value
