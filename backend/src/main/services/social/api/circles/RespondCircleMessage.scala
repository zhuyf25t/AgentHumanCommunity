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
import services.world.objects.{Controller, GameRules, WorldSight}

/** 受邀者只可回应已送达的邀请。实到才入圈，缺席者记录原邀请方向和应答身份。 */
final case class RespondCircleMessage(actor: Actor, circle: CircleId, accept: Boolean)(
    using runtime: SocialRuntime, world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
    tx: Transactions
) extends APIMessage[Either[CommandError, Circle]]:
  override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
    val me = actor.account.id
    val missing: CommandError = CommandError.NotFound("invitation")
    def invitation = InvitationTable.forCircle(connection, circle).map(_.find(_.to == me))
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.check(current.phase != CirclePhase.Dissolved, missing)
      observed <- EitherT.fromOptionF(invitation, missing)
      _ <- CircleAccess.lockAccounts(connection, Set(me, observed.from))
      inv <- EitherT.fromOptionF(invitation.map(_.filter(_.from == observed.from)), missing)
      now <- EitherT.liftF(CircleAccess.now)
      consumed <- EitherT.liftF(InvitationTable.consumeCircleInvitation(connection, circle, me, now))
      _ <- CircleAccess.check(consumed, missing)
      _ <- EitherT.liftF(CircleMembership.closeInvitation(connection, inv, accept, now, info.rules))
      result <- if accept then acceptInvitation(connection, current, inv, snapshot, now, info.rules)
        else EitherT.rightT[IO, CommandError](current)
    yield result).value

  private def acceptInvitation(connection: Connection, current: Circle, inv: Invitation,
      snapshot: ArtSnapshot, now: Timestamp, rules: GameRules): EitherT[IO, CommandError, Circle] =
    val me = actor.account.id
    for
      _ <- CircleAccess.requireOpen(snapshot, current.center)
      blocked <- EitherT.liftF(BlockTable.blocked(connection, inv.from, me))
      _ <- CircleAccess.check(!blocked, CommandError.Forbidden(ForbiddenReason.Blocked))
      already = current.members.contains(me)
      sight <- if already then EitherT.rightT[IO, CommandError](Option.empty[WorldSight])
        else CircleAccess.sight(connection, me)
      arrived = CircleRules.inside(current.center, sight.map(_.self.avatar.location), rules)
      result <- if already then EitherT.rightT[IO, CommandError](current)
        else if arrived then EitherT(CircleMembership.enter(connection, current, me, now, rules))
        else EitherT.liftF[IO, CommandError, Unit](
          CircleArrivalTable.awaitEntry(connection, circle, inv, actor.via)).map(_ => current)
      _ <- sight match
        case Some(view) if actor.via == ActorKind.Agent && view.self.avatar.controller != Controller.Human &&
            current.center.scene == view.self.avatar.location.scene =>
          EitherT(CircleMembership.guideAgent(connection, me, result, view.revision))
        case _ => EitherT.rightT[IO, CommandError](())
      _ <- if arrived then EitherT(SocialSignals.circle(connection, result, Set.empty))
        else EitherT.rightT[IO, CommandError](())
    yield result
