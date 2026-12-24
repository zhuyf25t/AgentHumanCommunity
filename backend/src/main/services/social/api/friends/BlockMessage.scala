package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.SocialEvent
import services.social.tables.{BlockTable, FriendshipTable, InvitationTable}
import services.social.utils.{FriendshipRules, InvitationFlow, SocialSignals}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.WorldRuntime

/** Blocking affects both directions of invitations and direct chat, never shared memberships. */
final case class BlockMessage(actor: Actor, other: AccountId)
    (using realtime: RealtimeRuntime, tx: Transactions, world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    val pair = Set(me, other)
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](world.pinArt(connection).void)
      _ <- EitherT(FriendshipRules.gate(connection, actor))
      _ <- EitherT(FriendshipRules.lockPair(connection, me, other))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT.liftF(BlockTable.block(connection, me, other, now))
      visible <- EitherT.liftF(InvitationTable.removePair(connection, me, other, now))
      removed <- EitherT.liftF(FriendshipTable.remove(connection, me, other))
      _ <- EitherT.liftF(visible.traverse_(inv => SocialSignals.publish(connection,
        SocialEvent.InvitationClosed(inv, false), pair)))
      _ <- EitherT.liftF(SocialSignals.publish(connection,
        SocialEvent.FriendshipChanged(me, other), pair).whenA(removed))
      _ <- EitherT.liftF(pair.toList.sortBy(_.toString).traverse_(account =>
        InvitationFlow.refresh(connection, account, now, world.gameRules)))
    yield ()).value
