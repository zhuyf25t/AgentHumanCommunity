package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, Actor}
import services.social.tables.BlockTable
import services.social.utils.FriendshipRules
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Revoke just the human actor's outgoing block. No prior access is restored. */
final case class UnblockMessage(actor: Actor, other: AccountId)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    (for
      _ <- EitherT.fromEither[IO](FriendshipRules.human(actor))
      _ <- EitherT(FriendshipRules.lockPair(connection, me, other))
      _ <- EitherT.liftF(BlockTable.unblock(connection, me, other))
    yield ()).value
