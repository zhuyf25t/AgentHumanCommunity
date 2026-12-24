package services.system.utils

import cats.effect.{IO, Resource}
import cats.syntax.all.*
import java.nio.file.{Files, LinkOption, Path}
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.system.Main
import services.system.api.{ArtRuntime, KeyedLocks, ReloadArtMessage, Transactions}
import services.system.objects.CommandError
import services.world.api.{CloseZoneMessage, OpenZoneMessage, WorldRuntime}
import services.world.objects.ZoneStatus

/** 启动时恢复未完成的维护。运行中只串行处理本机管理员的明确命令。 */
private[system] final class Maintenance(root: Option[Path])(using
  tx: Transactions, art: ArtRuntime, world: WorldRuntime,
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

  private def execute(directory: Path, cmd: LocalCommand): IO[Either[String, String]] =
    def zone(result: IO[Either[CommandError, Unit]], state: String): IO[Either[String, String]] =
      result.map(_.leftMap(_.productPrefix).map(_ => state))

    cmd match
      case LocalCommand.CloseZoneByAdmin(id) => restore *> zone(tx.live(CloseZoneMessage(id)), "Closed")
      case LocalCommand.OpenZoneByAdmin(id) => restore *> zone(tx.live(OpenZoneMessage(id)), "Open")
      case LocalCommand.ReloadArtByAdmin =>
        (restore *> publish(directory)).handleErrorWith { _ =>
          summary.map(current => Left(s"Maintenance failed $current"))
        }

  private[system] def service(enableCommands: Boolean): Resource[IO, Unit] =
    root match
      case Some(directory) if enableCommands => LocalChannel.listen(directory)(execute(directory, _))
      case _ => Resource.unit[IO]
