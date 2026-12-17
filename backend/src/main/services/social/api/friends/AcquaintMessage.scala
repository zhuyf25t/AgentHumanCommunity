package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import java.time.Duration
import services.agent.objects.GreetRate
import services.agent.tables.AgentSettingTable
import services.chat.objects.{ConversationId, MessageBody}
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{InvitationTable, SocialInviteReceiptTable}
import services.social.utils.{FriendshipRules, GreetingOpenings, InvitationFlow, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.{CheckSocialMessage, GetAvatarsMessage, GetWorldInfoMessage, SpendMpMessage, WorldRuntime}
import services.world.objects.{GameRules, SpendingScope}

/** A new greeting costs MP once. A reciprocal one creates the direct conversation immediately. */
final case class AcquaintMessage(
  actor: Actor, to: AccountId, key: IdempotencyKey, opening: Option[MessageBody]
)(using runtime: SocialRuntime, world: WorldRuntime, locks: KeyedLocks[ConversationId],
        realtime: RealtimeRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, Invitation]]:
  private val me = actor.account.id
  private val action = to.toString

  override def plan(connection: Connection): IO[Either[CommandError, Invitation]] =
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- EitherT(FriendshipRules.gate(connection, actor))
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      _ <- EitherT.fromEither[IO](FriendshipRules.distinct(me, to))
      old <- EitherT(InvitationFlow.replay(connection, me, InviteScope.Acquaint, key, action))
      result <- old match
        case Some(invitation) => EitherT.pure[IO, CommandError](invitation)
        case None => withPair(connection, info.rules)
    yield result).value

  private def withPair(connection: Connection, rules: GameRules): EitherT[IO, CommandError, Invitation] =
    for
      _ <- EitherT(FriendshipRules.lockPair(connection, me, to))
      atLock <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      forward <- EitherT.liftF(InvitationTable.pending(connection, me, to,
        InvitationSubject.Acquaint, atLock, includeQueued = true))
      reverse <- EitherT.liftF(InvitationTable.pending(connection, to, me,
        InvitationSubject.Acquaint, atLock, includeQueued = true))
      _ <- EitherT(CheckSocialMessage(me, Set(me, to)).plan(connection))
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      _ <- EitherT.fromEither[IO](FriendshipRules.nearby(
        avatars.find(_.accountId == me).map(_.location),
        avatars.find(_.accountId == to).map(_.location), rules))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT(FriendshipRules.mayAcquaint(connection, me, to, now))
      same = forward.filter(_.expiresAt.forall(now.isBefore))
      reciprocal = reverse.filter(_.expiresAt.forall(now.isBefore))
      line = opening.map(GreetingOpenings.prepare(actor, _, key, now))
      result <- same match
        case Some(invitation) =>
          EitherT.liftF[IO, CommandError, Unit](line.traverse_ { fresh =>
            sequence(connection, me, to).flatMap(arrival =>
              GreetingOpenings.stage(connection, arrival, Some(fresh)))
          }).as(invitation)
        case None => create(connection, rules, now, reciprocal, line)
      usage = Option.when(actor.via == ActorKind.Agent && same.isEmpty)(to)
      _ <- EitherT(InvitationFlow.remember(connection, me, InviteScope.Acquaint,
        key, action, result, now, usage))
    yield result

  private def sequence(connection: Connection, x: AccountId, y: AccountId): IO[Long] =
    InvitationTable.acquaintSeq(connection, x, y).flatMap(
      IO.fromOption(_)(new IllegalStateException("Missing greeting sequence")))

  private def create(
    connection: Connection, rules: GameRules, now: Timestamp,
    reverse: Option[Invitation], line: Option[Opening]
  ): EitherT[IO, CommandError, Invitation] =
    val invitation = Invitation(me, to, InvitationSubject.Acquaint, None)
    for
      _ <- EitherT(checkRate(connection, now))
      _ <- EitherT(SpendMpMessage(me, rules.acquaintCost, SpendingScope.InSceneOnly).plan(connection))
      result <- reverse match
        case None =>
          EitherT.liftF[IO, CommandError, Invitation] {
            InvitationFlow.offer(connection, invitation, now, rules).flatMap { case (arrival, current) =>
              line.traverse_(value => GreetingOpenings.stage(connection, arrival, Some(value))).as(current)
            }
          }
        case Some(first) =>
          val current = invitation.copy(expiresAt = Some(now.plusSeconds(rules.inviteTtlSec.toLong)))
          val parties = Set(me, to)
          for
            arrival <- EitherT.liftF[IO, CommandError, Long](sequence(connection, to, me))
            id <- EitherT(FriendshipRules.confirm(connection, actor, first, now, rules))
            _ <- EitherT.liftF {
              val closed = List(first).filter(_.expiresAt.isDefined) :+ current
              closed.traverse_(i => SocialSignals.publish(connection,
                SocialEvent.InvitationClosed(i, true), parties)) *>
                SocialSignals.publish(connection, SocialEvent.FriendshipChanged(me, to), parties) *>
                parties.toList.sortBy(_.toString).traverse_(account =>
                  InvitationFlow.refresh(connection, account, now, rules)) *>
                GreetingOpenings.deliver(connection, arrival, line, id, now)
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
