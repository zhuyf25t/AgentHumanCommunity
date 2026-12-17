package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.SocialEvent
import services.social.tables.FriendshipTable
import services.social.utils.{FriendshipRules, SocialSignals}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.CommandError

/** Drop the direct relationship and both parties' access, keeping chat history in storage. */
final case class RemoveFriendMessage(actor: Actor, other: AccountId)
    (using realtime: RealtimeRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    (for
      _ <- EitherT.fromEither[IO](FriendshipRules.human(actor))
      _ <- EitherT(FriendshipRules.lockPair(connection, me, other))
      removed <- EitherT.liftF(FriendshipTable.remove(connection, me, other))
      _ <- EitherT.liftF(SocialSignals.publish(connection,
        SocialEvent.FriendshipChanged(me, other), Set(me, other)).whenA(removed))
    yield ()).value
