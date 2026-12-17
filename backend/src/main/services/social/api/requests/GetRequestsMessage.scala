package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.Actor
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.social.objects.{MissedRequest, Requests}
import services.social.tables.{InvitationTable, MissedRequestTable}
import services.social.utils.{FriendshipRules, InvitationFlow}
import services.system.api.{Connection, NoRequestMessage, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetAvatarsMessage, GetVisibleTilesMessage, GetWorldInfoMessage, WorldRuntime}
import services.world.objects.Tile

/** Opening the human inbox also archives expired requests and fills newly available slots. */
final case class GetRequestsMessage(actor: Actor)
    (using world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions)
    extends NoRequestMessage[Either[CommandError, Requests]]:
  override def plan(connection: Connection): IO[Either[CommandError, Requests]] =
    val me = actor.account.id
    (for
      _ <- EitherT.fromEither[IO](FriendshipRules.human(actor))
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      rules = info.rules
      found <- EitherT.liftF(AccountTable.lock(connection, me))
      _ <- EitherT.cond[IO](found, (), CommandError.NotFound("account"))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      _ <- EitherT.liftF(InvitationFlow.refresh(connection, me, now, rules))
      active <- EitherT.liftF(InvitationTable.active(connection, me, now))
      queued <- EitherT.liftF(InvitationTable.queuedCount(connection, me))
      expired <- EitherT.liftF(MissedRequestTable.forMember(connection, me,
        now.plusSeconds(-86400L * rules.missedKeepDays)))
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      locations = avatars.map(a => a.accountId -> a.location).toMap
      sight <- locations.get(me) match
        case None => EitherT.pure[IO, CommandError](Set.empty[Tile])
        case Some(here) => EitherT(GetVisibleTilesMessage(here).plan(connection))
      missed = expired.map { case (invitation, at) =>
        val visible = locations.get(me).exists(here => locations.get(invitation.from).exists(
          location => location.scene == here.scene && sight.contains(location.tile)))
        MissedRequest(invitation, at, visible)
      }
      result <- EitherT.liftF(IO.fromEither(Requests.forDelivery(
        Requests(active.filter(_.to == me), missed, queued), me, rules)
        .leftMap(new IllegalStateException(_))))
    yield result).value
