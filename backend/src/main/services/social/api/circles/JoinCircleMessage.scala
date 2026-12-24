package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.*

/** 到场者主动加入。锁内复核位置和接纳期限，人数达到门槛时一并固定。 */
final case class JoinCircleMessage(actor: Actor, circle: CircleId)(
    using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
    tx: Transactions
) extends APIMessage[Either[CommandError, Circle]]:
  override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
    val me = actor.account.id
    (for
      snapshot <- EitherT.liftF[IO, CommandError, ArtSnapshot](world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      current <- CircleAccess.lock(connection, circle)
      _ <- CircleAccess.lockAccounts(connection, Set(me))
      _ <- CircleAccess.requireOpen(snapshot, current.center)
      _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
      locations <- EitherT(GetAvatarLocationsMessage(Set(me)).plan(connection))
      here = locations.get(me)
      _ <- EitherT.fromEither[IO](CircleRules.inRange(current.center, here, world.gameRules))
      now <- EitherT.liftF(CircleAccess.now)
      joined <- EitherT(CircleMembership.enter(connection, current, me, now, world.gameRules))
      _ <- if joined.phase == current.phase then EitherT.rightT[IO, CommandError](())
           else EitherT(UpdateBodyCircleMessage(circle, CircleRules.landmark(joined)).plan(connection))
      _ <- EitherT(SocialSignals.circle(connection, joined, Set.empty))
    yield joined).value
