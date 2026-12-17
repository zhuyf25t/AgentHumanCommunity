package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.social.objects.SocialWork
import services.social.tables.{CircleTable, GroupTable, InvitationTable, MissedRequestTable, SocialInviteReceiptTable}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetWorldInfoMessage, WorldRuntime}

/** Candidate IDs are hints. Each scheduled transaction locks and rechecks its own target. */
final case class PrepareSocialWorkMessage()(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, SocialWork]]:
  override def plan(connection: Connection): IO[Either[CommandError, SocialWork]] =
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      circles <- EitherT.liftF(CircleTable.liveCircles(connection))
      groups <- EitherT.liftF(GroupTable.due(connection, now))
      recipients <- EitherT.liftF(InvitationTable.inboxWork(connection, now, info.rules.pendingRequestCap))
      _ <- EitherT.liftF(MissedRequestTable.clearOld(connection,
        now.plusSeconds(-86400L * info.rules.missedKeepDays)))
      _ <- EitherT.liftF(SocialInviteReceiptTable.clearOld(connection, now))
    yield SocialWork(circles.map(_._1.id), groups, recipients.distinct)).value
