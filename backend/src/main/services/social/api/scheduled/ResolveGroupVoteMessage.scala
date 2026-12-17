package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.social.utils.GroupBallot
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetWorldInfoMessage, WorldRuntime}

/** 扫描结果只提供候选群号。锁内复查未答票及截止时间，重复扫描不再写公告。 */
final case class ResolveGroupVoteMessage(group: GroupId)(
  using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions,
  world: WorldRuntime
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      current <- EitherT.liftF(GroupTable.lock(connection, group))
      _ <- current match
        case Some(candidate @ Group(_, _, _, _, _, GroupPhase.Voting(deadline, _))) =>
          for
            _ <- GroupBallot.lockRecipients(connection, group, Set.empty)
            pending <- EitherT.liftF(InvitationTable.pendingGroup(connection, group))
            now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
            _ <-
              if pending.nonEmpty && now.isBefore(deadline) then EitherT.rightT[IO, CommandError](())
              else EitherT(GroupBallot.settle(connection, candidate, now, Set.empty, info.rules)).void
          yield ()
        case _ => EitherT.rightT[IO, CommandError](())
    yield ()).value
