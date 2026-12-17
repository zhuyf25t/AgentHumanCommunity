package services.system.utils

import cats.effect.{IO, Resource}
import cats.effect.std.Mutex
import cats.syntax.all.*
import java.nio.file.{Files, LinkOption, Path}
import scala.concurrent.duration.*
import services.chat.objects.ConversationId
import services.identity.objects.Handle
import services.profile.api.{GrantSkinMessage, RevokeSkinMessage}
import services.profile.objects.SkinId
import services.realtime.api.RealtimeRuntime
import services.social.api.SocialRuntime
import services.system.Main
import services.system.api.{ArtRuntime, KeyedLocks, ReloadArtMessage, Transactions}
import services.system.objects.CommandError
import services.world.api.{CloseZoneMessage, OpenZoneMessage, WorldRuntime}
import services.world.objects.ZoneStatus

/** One owner for zone changes, release changes and grants. Gameplay never takes this mutex. */
private[system] final class Maintenance(root: Option[Path])(using
  tx: Transactions, art: ArtRuntime, world: WorldRuntime, social: SocialRuntime,
  realtime: RealtimeRuntime, locks: KeyedLocks[ConversationId]
):
  private val reload = ReloadArtMessage(root.getOrElse(Path.of(".")))

  private[system] def restore: IO[Unit] =
    for
      _ <- Main.requireSuccess(reload.recover)
      snapshot <- art.read
      closing = snapshot.status.collect { case (id, ZoneStatus.Closing(_)) => id }
      _ <- closing.toList.sortBy(_.toString).traverse_(id => Main.requireSuccess(tx.live(CloseZoneMessage(id))))
      _ <- snapshot.reopening.keys.toList.sortBy(_.toString)
        .traverse_(id => Main.requireSuccess(tx.live(OpenZoneMessage(id))))
    yield ()

  private def summary: IO[String] =
    art.read.map(s => s"release=${s.release} pending=${s.pending}")

  private def publish(directory: Path): IO[Either[String, String]] =
    val available = IO.blocking(ArtControl.hasCandidate(directory) ||
      Files.isRegularFile(directory.resolve("rejected.json"), LinkOption.NOFOLLOW_LINKS))
    available.flatMap {
      case false => summary.map(Right(_))
      case true =>
        tx.live(reload).flatMap { outcome =>
          summary.map(current => outcome.fold(err => Left(s"${err.productPrefix} $current"), _ => Right(current)))
        }
    }

  private def skin(
    directory: Path, handle: Handle, skin: SkinId, grant: Boolean
  ): IO[Either[String, String]] =
    ArtControl.publishLock(directory).use { _ =>
      art.read.flatMap { active =>
        if active.pending then IO.pure(Left("Maintenance required"))
        else art.verifyActive(active).flatMap {
          case Left(_) => IO.pure(Left("Active release changed"))
          case Right(()) =>
            val result =
              if grant then tx.run(GrantSkinMessage(handle, skin, active.skins))
              else tx.run(RevokeSkinMessage(handle, skin, active.skins))
            result.map(_.leftMap(_.productPrefix).map(_ => if grant then "Granted" else "Revoked"))
        }
      }
    }

  private def execute(directory: Path, cmd: LocalCommand): IO[Either[String, String]] =
    def zone(result: IO[Either[CommandError, Unit]], state: String): IO[Either[String, String]] =
      result.map(_.leftMap(_.productPrefix).map(_ => state))

    cmd match
      case LocalCommand.Close(id) => restore *> zone(tx.live(CloseZoneMessage(id)), "Closed")
      case LocalCommand.Open(id) => restore *> zone(tx.live(OpenZoneMessage(id)), "Open")
      case LocalCommand.Reload =>
        (restore *> publish(directory)).handleErrorWith { _ =>
          summary.map(current => Left(s"Maintenance failed $current"))
        }
      case LocalCommand.Grant(name, id) => skin(directory, name, id, grant = true)
      case LocalCommand.Revoke(name, id) => skin(directory, name, id, grant = false)

  private[system] def service(enableCommands: Boolean): Resource[IO, Unit] =
    root match
      case None => Resource.unit[IO]
      case Some(directory) =>
        val poll = restore *> art.candidateReady.flatMap {
          case false => IO.unit
          case true => Main.requireSuccess(tx.live(reload)).void
        }
        for
          mutex <- Resource.eval(Mutex[IO])
          _ <- Main.every("release check", 5.seconds, mutex.lock.surround(poll))
          _ <- if enableCommands then
            LocalChannel.listen(directory)(cmd => mutex.lock.surround(execute(directory, cmd)))
          else Resource.unit[IO]
        yield ()
