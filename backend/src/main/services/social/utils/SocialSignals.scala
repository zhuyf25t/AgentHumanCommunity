package services.social.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.api.{PublishRealtimeMessage, RealtimeRuntime}
import services.realtime.objects.{BusItem, Event}
import services.social.objects.{Circle, Group, SocialEvent}
import services.system.api.{Connection, Transactions}
import services.system.objects.CommandError
import services.world.api.{GetAvatarsMessage, GetVisibleTilesMessage, WorldRuntime}

/** Request and relationship updates carry no private messages. */
private[social] object SocialSignals:
  private[social] def publish(
    connection: Connection, event: SocialEvent, audience: Set[AccountId]
  )(using realtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    val recipients = event match
      case SocialEvent.InvitationSent(i)      => audience.intersect(Set(i.from, i.to))
      case SocialEvent.InvitationClosed(i, _) => audience.intersect(Set(i.from, i.to))
      case SocialEvent.FriendshipChanged(a, b) => audience.intersect(Set(a, b))
      case SocialEvent.CircleChanged(_) | SocialEvent.GroupChanged(_) => audience
    if recipients.isEmpty then IO.unit
    else
      val item = BusItem.Domain(recipients, Event.Social(event))
      connection.afterCommit {
        tx.live(PublishRealtimeMessage(item)).attempt.flatMap {
          case Right(Right(_)) => IO.unit
          case _ => IO.println(s"Social event delivery failed (${event.productPrefix})")
        }
      }

  private[social] def circle(
    connection: Connection, current: Circle, departed: Set[AccountId]
  )(using world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions): IO[Either[CommandError, Unit]] =
    val involved = current.members.toSet ++ departed
    val center = current.center
    (for
      snap <- EitherT.liftF[IO, CommandError, services.system.objects.ArtSnapshot](world.pinArt(connection))
      observers <- if CircleRules.open(snap, center) then
        for
          avatars <- EitherT(GetAvatarsMessage().plan(connection))
          local = avatars.filter(a => a.location.scene == center.scene && !involved.contains(a.accountId))
          visible <- local.traverse { avatar =>
            EitherT(GetVisibleTilesMessage(avatar.location).plan(connection)).map { tiles =>
              Option.when(tiles.contains(center.tile))(avatar.accountId)
            }
          }
        yield visible.flatten.toSet
      else EitherT.pure[IO, CommandError](Set.empty[AccountId])
      _ <- EitherT.liftF(publish(connection, SocialEvent.CircleChanged(current), involved ++ observers))
    yield ()).value

  private[social] def group(
    connection: Connection, current: Group, others: Set[AccountId]
  )(using realtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    publish(connection, SocialEvent.GroupChanged(current), current.members.toSet ++ others)

