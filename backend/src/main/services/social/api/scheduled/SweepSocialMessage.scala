package services.social.api

import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.objects.SocialWork
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable, NoRequestMessage, Transactions}
import services.system.objects.CommandError
import services.world.api.WorldRuntime

/** The scheduler holds no database connection between independent pieces of work. */
final case class SweepSocialMessage()(
  using world: WorldRuntime, locks: KeyedLocks[ConversationId],
  realtime: RealtimeRuntime, tx: Transactions
) extends NoRequestMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    tx.run(PrepareSocialWorkMessage()).attempt.flatMap {
      case Left(error) =>
        IO.println(s"Social sweep preparation failed (${error.getClass.getSimpleName})") *>
          IO.raiseError[Either[CommandError, Unit]](error)
      case Right(Left(error)) =>
        IO.println(s"Social sweep preparation rejected (${error.productPrefix})")
          .as(Left(error): Either[CommandError, Unit])
      case Right(Right(work)) => process(work).as(Right(()): Either[CommandError, Unit])
    }

  private def process(work: SocialWork): IO[Unit] =
    for
      _ <- work.circles.traverse_(id =>
        runOne(s"circle $id", SweepCircleMessage(id)))
      _ <- work.groups.traverse_(id =>
        runOne(s"vote $id", ResolveGroupVoteMessage(id)))
      _ <- work.recipients.traverse_(id =>
        runOne(s"inbox $id", RefreshInboxMessage(id)))
    yield ()

  private def runOne(target: String, message: APIMessage[Either[CommandError, Unit]]): IO[Unit] =
    tx.run(message).attempt.flatMap {
      case Right(Right(_)) => IO.unit
      case Right(Left(error)) =>
        IO.println(s"Social sweep rejected $target (${error.productPrefix})")
      case Left(error) =>
        IO.println(s"Social sweep failed $target (${error.getClass.getSimpleName})")
    }
