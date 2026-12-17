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

/** 真人创建者可远程改名。持圈锁重读成员资格，写公告后返回同一会话的最新圈。 */
final case class RenameCircleMessage(actor: Actor, circle: CircleId, name: ChannelName)(
    using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
    tx: Transactions
) extends APIMessage[Either[CommandError, Circle]]:
  override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
    (for
      _ <- CircleAccess.check(actor.via == ActorKind.Human, CommandError.Forbidden(ForbiddenReason.HumanOnly))
      _ <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.check(current.phase != CirclePhase.Dissolved,
        CommandError.Conflict(ConflictReason.CircleDissolved))
      _ <- CircleAccess.check(CircleRules.canManage(current, actor.account.id),
        CommandError.Forbidden(ForbiddenReason.NotCreator))
      _ <- CircleAccess.check(!CircleRules.reopening(snapshot, current.center),
        CommandError.Conflict(ConflictReason.MaintenanceRequired))
      now <- EitherT.liftF(CircleAccess.now)
      _ <- EitherT.liftF(CircleTable.rename(connection, circle, name))
      _ <- CircleMembership.announce(connection, current,
        s"@${actor.account.handle} 将圈名改为「${name.text}」。", now)
      updated <- EitherT.fromOptionF(CircleTable.get(connection, circle), CommandError.NotFound("circle"): CommandError)
      _ <- EitherT(SocialSignals.circle(connection, updated, Set.empty))
    yield updated).value
