package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import java.time.Duration
import services.agent.objects.GreetRate
import services.agent.tables.AgentSettingTable
import services.chat.objects.ConversationId
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{InvitationTable, SocialInviteReceiptTable}
import services.social.utils.{FriendshipRules, InvitationFlow, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.{CheckSocialMessage, GetAvatarLocationsMessage, SpendMpMessage, WorldRuntime}
import services.world.objects.{GameRules, SpendingScope}

/** A new greeting costs MP once. A reciprocal one creates the direct conversation immediately. */
final case class AcquaintMessage(actor: Actor, to: AccountId, key: IdempotencyKey)(
  using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions
)
    extends APIMessage[Either[CommandError, Invitation]]:
  private val me = actor.account.id

  override def plan(connection: Connection): IO[Either[CommandError, Invitation]] =
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](world.pinArt(connection).void)
      _ <- EitherT(FriendshipRules.gate(connection, actor))
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      // 两个账号按固定次序加锁。同一发起者的并发重试在检查回执前串行。
      locked <- EitherT.liftF(FriendshipRules.lockPair(connection, me, to))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      old <- EitherT.liftF(SocialInviteReceiptTable.find(connection, me, key, now))
      result <- old match
        case Some(invitation) => EitherT.cond[IO](invitation.to == to, invitation,
          CommandError.Conflict(ConflictReason.IdempotencyKey): CommandError)
        case None => EitherT.fromEither[IO](locked).flatMap(_ => withPair(connection, world.gameRules, now))
    yield result).value

  private def withPair(connection: Connection, rules: GameRules, atLock: Timestamp)
      : EitherT[IO, CommandError, Invitation] =
    for
      forward <- EitherT.liftF(InvitationTable.pending(connection, me, to,
        InvitationSubject.Acquaint, atLock, includeQueued = true))
      reverse <- EitherT.liftF(InvitationTable.pending(connection, to, me,
        InvitationSubject.Acquaint, atLock, includeQueued = true))
      _ <- EitherT(CheckSocialMessage(me, Set(me, to)).plan(connection))
      locations <- EitherT(GetAvatarLocationsMessage(Set(me, to)).plan(connection))
      _ <- EitherT.fromEither[IO](FriendshipRules.nearby(locations.get(me), locations.get(to), rules))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT(FriendshipRules.mayAcquaint(connection, me, to, now))
      same = forward.filter(_.expiresAt.forall(now.isBefore))
      reciprocal = reverse.filter(_.expiresAt.forall(now.isBefore))
      result <- same match
        case Some(invitation) => EitherT.pure[IO, CommandError](invitation)
        case None => create(connection, rules, now, reciprocal)
      usage = Option.when(actor.via == ActorKind.Agent && same.isEmpty)(now)
      stored <- EitherT.liftF(SocialInviteReceiptTable.remember(connection, me, key, to, result.expiresAt, now, usage))
      _ <- EitherT.cond[IO](stored, (), CommandError.Conflict(ConflictReason.IdempotencyKey): CommandError)
    yield result

  private def create(
    connection: Connection, rules: GameRules, now: Timestamp, reverse: Option[Invitation]
  ): EitherT[IO, CommandError, Invitation] =
    val invitation = Invitation(me, to, InvitationSubject.Acquaint, None)
    for
      _ <- EitherT(checkRate(connection, now))
      _ <- EitherT(SpendMpMessage(me, rules.acquaintCost, SpendingScope.InSceneOnly).plan(connection))
      result <- reverse match
        case None =>
          EitherT.liftF(InvitationFlow.offer(connection, invitation, now, rules))
        case Some(first) =>
          val current = invitation.copy(expiresAt = Some(now.plusSeconds(rules.inviteTtlSec.toLong)))
          val parties = Set(me, to)
          for
            _ <- EitherT(FriendshipRules.confirm(connection, actor, first, now, rules))
            _ <- EitherT.liftF {
              val closed = List(first).filter(_.expiresAt.isDefined) :+ current
              closed.traverse_(i => SocialSignals.publish(connection,
                SocialEvent.InvitationClosed(i, true), parties)) *>
                SocialSignals.publish(connection, SocialEvent.FriendshipChanged(me, to), parties) *>
                parties.toList.sortBy(_.toString).traverse_(account =>
                  InvitationFlow.refresh(connection, account, now, rules))
            }
          yield current
    yield result

  /** Count distinct targets in the half-open hourly window, under the sender's account lock. */
  private def checkRate(connection: Connection, now: Timestamp): IO[Either[CommandError, Unit]] =
    if actor.via == ActorKind.Human then IO.pure(Right(()))
    else
      for
        settings <- AgentSettingTable.effective(connection, me)
        recent <- SocialInviteReceiptTable.greetedSinceHour(connection, me, now)
      yield
        val limit = settings.greets.toInt
        val used = recent.size
        if limit == 0 then Left(CommandError.Forbidden(ForbiddenReason.GreetDisabled))
        else if GreetRate.permits(settings.greets, used) || (used == limit && recent.contains(to)) then
          Right(())
        else
          val freesAt = recent.values.toList.sorted.apply(used - limit).plusSeconds(3600L)
          Left(CommandError.RateLimited(Duration.between(now.toInstant, freesAt.toInstant).toMillis.max(1L)))
