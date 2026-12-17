package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.identity.objects.{AccountId, Actor}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.InvitationTable
import services.social.utils.{FriendshipRules, GreetingOpenings, InvitationFlow, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetWorldInfoMessage, WorldRuntime}

/** Only the trusted addressee can close this precise, delivered friend request. */
final case class RespondFriendMessage(
  actor: Actor, from: AccountId, subject: FriendInvitationSubject, accept: Boolean
)(using runtime: SocialRuntime, world: WorldRuntime, locks: KeyedLocks[ConversationId],
        realtime: RealtimeRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, Relations]]:
  override def plan(connection: Connection): IO[Either[CommandError, Relations]] =
    val me = actor.account.id
    val participants = Set(me, from)
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      _ <- subject match
        case InvitationSubject.Acquaint => EitherT(FriendshipRules.gate(connection, actor))
        case InvitationSubject.Promote => EitherT.fromEither[IO](FriendshipRules.human(actor))
      _ <- EitherT(FriendshipRules.lockPair(connection, me, from))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      current <- EitherT.fromOptionF(InvitationTable.pending(connection, from, me, subject, now),
        CommandError.NotFound("invitation"))
      arrival <- subject match
        case InvitationSubject.Acquaint =>
          EitherT.liftF[IO, CommandError, Option[Long]](InvitationTable.acquaintSeq(connection, from, me))
        case InvitationSubject.Promote => EitherT.pure[IO, CommandError](Option.empty[Long])
      reverse <- EitherT.liftF(if accept then
        InvitationTable.pending(connection, me, from, subject, now)
      else IO.pure(Option.empty[Invitation]))
      _ <- if accept then
        for
          id <- EitherT(FriendshipRules.confirm(connection, actor, current, now, info.rules))
          _ <- EitherT.liftF(arrival.traverse_(seq =>
            GreetingOpenings.deliver(connection, seq, None, id, now)))
        yield ()
      else
        for
          removed <- EitherT.liftF[IO, CommandError, Int](
            InvitationTable.close(connection, from, me, subject, both = false))
          _ <- EitherT.cond[IO](removed == 1, (), CommandError.NotFound("invitation"))
          _ <- EitherT.liftF(arrival.traverse_(seq => GreetingOpenings.stage(connection, seq, None)))
        yield ()
      _ <- EitherT.liftF((current :: reverse.toList).traverse_(i =>
        SocialSignals.publish(connection, SocialEvent.InvitationClosed(i, accept), participants)))
      _ <- EitherT.liftF(SocialSignals.publish(connection,
        SocialEvent.FriendshipChanged(from, me), participants).whenA(accept))
      _ <- EitherT.liftF(participants.toList.sortBy(_.toString).traverse_(account =>
        InvitationFlow.refresh(connection, account, now, info.rules)))
      relations <- EitherT(GetRelationsMessage(me).plan(connection))
    yield relations).value
