package services.social.api

import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.objects.{CircleGuidance, SocialWork}
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable, NoRequestMessage, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.WorldRuntime

/** The scheduler holds no database connection between independent pieces of work. */
final case class SweepSocialMessage()(
  using runtime: SocialRuntime, world: WorldRuntime, locks: KeyedLocks[ConversationId],
  realtime: RealtimeRuntime, tx: Transactions
) extends NoRequestMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    for
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      _ <- runtime.openings.update(_.filter { case (_, opening) => now.isBefore(opening.until) })
      result <- tx.run(PrepareSocialWorkMessage()).attempt.flatMap {
        case Left(error) =>
          IO.println(s"Social sweep preparation failed (${error.getClass.getSimpleName})") *>
            IO.raiseError[Either[CommandError, Unit]](error)
        case Right(Left(error)) =>
          IO.println(s"Social sweep preparation rejected (${error.productPrefix})")
            .as(Left(error): Either[CommandError, Unit])
        case Right(Right(work)) => process(work).as(Right(()): Either[CommandError, Unit])
      }
    yield result

  private def process(work: SocialWork): IO[Unit] =
    for
      _ <- work.circles.traverse_ { circle =>
        runOne(s"circle $circle", SweepCircleMessage(circle)).flatMap { reply =>
          // Guidance must wait for commit and release of the original circle transaction.
          reply.toList.flatten.sortBy(accountKey).traverse_ { guidance =>
            runOne(s"guide $circle ${accountKey(guidance)}",
              GuideCircleAgentMessage(circle, guidance)).void
          }
        }
      }
      _ <- work.groups.traverse_(id =>
        runOne(s"vote $id", ResolveGroupVoteMessage(id)).void)
      _ <- work.recipients.traverse_(id =>
        runOne(s"inbox $id", RefreshInboxMessage(id)).void)
    yield ()

  private def accountKey(guidance: CircleGuidance): String = guidance match
    case CircleGuidance.Approaching(account) => account.toString
    case CircleGuidance.Joined(account) => account.toString

  private def runOne[A](target: String, message: APIMessage[Either[CommandError, A]]): IO[Option[A]] =
    tx.run(message).attempt.flatMap {
      case Right(Right(value)) => IO.pure(Some(value))
      case Right(Left(error)) =>
        IO.println(s"Social sweep rejected $target (${error.productPrefix})").as(None)
      case Left(error) =>
        IO.println(s"Social sweep failed $target (${error.getClass.getSimpleName})").as(None)
    }
