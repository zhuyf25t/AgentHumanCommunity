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

/** 仅仍在册的真人创建者可修改黄圈开放性。同步公开地标，保留已有邀请。 */
final case class SetOpennessMessage(actor: Actor, circle: CircleId, openness: Openness)(
    using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
    tx: Transactions
) extends APIMessage[Either[CommandError, Circle]]:
  override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
    (for
      _ <- CircleAccess.check(actor.via == ActorKind.Human, CommandError.Forbidden(ForbiddenReason.HumanOnly))
      _ <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.check(CircleRules.canManage(current, actor.account.id),
        CommandError.Forbidden(ForbiddenReason.NotCreator))
      settled = current.phase match
        case CirclePhase.Settled(_) => true
        case CirclePhase.Proposed(_) | CirclePhase.Forming(_) | CirclePhase.Dissolved => false
      _ <- CircleAccess.check(settled, CommandError.Conflict(ConflictReason.NotSettled))
      _ <- CircleAccess.requireOpen(snapshot, current.center)
      now <- EitherT.liftF(CircleAccess.now)
      _ <- EitherT.liftF(CircleTable.setPhase(connection, circle, CirclePhase.Settled(openness)))
      updated <- EitherT.fromOptionF(CircleTable.get(connection, circle), CommandError.NotFound("circle"): CommandError)
      _ <- EitherT(UpdateBodyCircleMessage(circle, CircleRules.landmark(updated)).plan(connection))
      text = openness match
        case Openness.Open => "圈已设为开放。"
        case Openness.Closed => "圈已设为不开放。"
      _ <- CircleMembership.announce(connection, updated, text, now)
      _ <- EitherT(SocialSignals.circle(connection, updated, Set.empty))
    yield updated).value
