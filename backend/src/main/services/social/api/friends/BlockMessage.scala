package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.SocialEvent
import services.social.tables.{BlockTable, CircleArrivalTable, FriendshipTable, InvitationTable}
import services.social.utils.{FriendshipRules, GreetingOpenings, InvitationFlow, SocialSignals}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetWorldInfoMessage, WorldRuntime}

/** Blocking affects both directions of invitations and direct chat, never shared memberships. */
final case class BlockMessage(actor: Actor, other: AccountId)
    (using runtime: SocialRuntime, realtime: RealtimeRuntime, tx: Transactions, world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    val pair = Set(me, other)
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- EitherT(FriendshipRules.gate(connection, actor))
      _ <- EitherT(FriendshipRules.lockPair(connection, me, other))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT.liftF(BlockTable.block(connection, me, other, now))
      first <- EitherT.liftF(InvitationTable.acquaintSeq(connection, me, other))
      second <- EitherT.liftF(InvitationTable.acquaintSeq(connection, other, me))
      visible <- EitherT.liftF(InvitationTable.removePair(connection, me, other, now))
      _ <- EitherT.liftF(CircleArrivalTable.removePair(connection, me, other))
      removed <- EitherT.liftF(FriendshipTable.remove(connection, me, other))
      _ <- EitherT.liftF(List(first, second).flatten.sorted.traverse_(arrival =>
        GreetingOpenings.stage(connection, arrival, None)))
      _ <- EitherT.liftF(visible.traverse_(inv => SocialSignals.publish(connection,
        SocialEvent.InvitationClosed(inv, false), pair)))
      _ <- EitherT.liftF(SocialSignals.publish(connection,
        SocialEvent.FriendshipChanged(me, other), pair).whenA(removed))
      _ <- EitherT.liftF(pair.toList.sortBy(_.toString).traverse_(account =>
        InvitationFlow.refresh(connection, account, now, info.rules)))
    yield ()).value
