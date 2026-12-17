package services.system.api

import cats.effect.{Clock, IO, Ref, Resource}
import cats.effect.std.{Mutex, Semaphore}
import cats.syntax.all.*
import java.nio.file.{Files, Path}
import services.profile.api.LoadSkinCatalogMessage
import services.profile.objects.{SkinAccess, SkinCatalog, SkinDefinition, SkinId}
import services.system.objects.*
import services.system.utils.{ArtControl, ArtFiles}
import services.world.api.LoadCampusMessage
import services.world.objects.{ZoneId, ZoneStatus}

/** The immutable snapshot is pinned once per connection. File streams use an independent lease. */
final class ArtRuntime private[system] (
  private val current: Ref[IO, ArtSnapshot],
  private val shared: Resource[IO, Unit],
  private val exclusive: Resource[IO, Unit],
  private val config: AppConfig,
  private val halted: Ref[IO, Boolean],
  private val fileMutex: Mutex[IO],
  private val readers: Ref[IO, Map[Path, Int]]
):
  private val pinned = LocalKey.fresh[ArtSnapshot]()
  private val busy = CommandError.Conflict(ConflictReason.MaintenanceRequired)

  def read: IO[ArtSnapshot] = halted.get.flatMap {
    case false => current.get
    case true => IO.raiseError(new IllegalStateException("Asset commit interrupted. Restart required."))
  }

  def pin(connection: Connection): IO[ArtSnapshot] =
    connection.once(pinned, shared.evalMap(_ => read))

  def pinCards(connection: Connection): IO[Either[CommandError, ArtSnapshot]] =
    pin(connection).map(s => Either.cond(s.pendingSkins.isEmpty, s, busy))

  private[system] def candidateReady: IO[Boolean] =
    IO.blocking(config.assetRoot.exists(ArtControl.hasCandidate))

  private[system] def verifyActive(expected: ArtSnapshot): IO[Either[CommandError, Unit]] =
    shared.use { _ =>
      read.flatMap { active =>
        IO.blocking {
          Either.cond((active eq expected) && config.assetRoot.forall(root =>
            ArtControl.active(root).contains(ArtControl.state(expected))), (), busy)
        }
      }
    }

  private def external[A](op: Path => A): IO[Unit] =
    config.assetRoot.traverse_(root => IO.blocking(op(root)).void)

  /** No business locks or transactions in this section. After the rename we must publish or halt. */
  private def commit(
    before: ArtSnapshot, next: ArtSnapshot, landmarks: IO[Unit] = IO.unit
  ): IO[Unit] = IO.uncancelable { _ =>
    for
      _ <- IO(ArtControl.validate(next))
      _ <- external { root =>
        require(ArtControl.active(root).contains(ArtControl.state(before)), "Active package changed")
        ArtControl.write(root, next)
      }
      _ <- (external(ArtControl.sync) *> landmarks *> current.set(next)).onError(_ => halted.set(true))
    yield ()
  }

  private def transition[A](
    update: (ArtSnapshot, Timestamp) => Either[CommandError, (ArtSnapshot, A)],
    landmarks: IO[Unit] = IO.unit
  ): IO[Either[CommandError, A]] =
    exclusive.use { _ =>
      (read, Clock[IO].realTimeInstant).tupled.flatMap { (before, now) =>
        update(before, Timestamp.fromInstant(now)) match
          case Left(err) => IO.pure(Left(err))
          case Right((after, value)) =>
            (if before eq after then IO.unit else commit(before, after, landmarks)).as(Right(value))
      }
    }

  private[system] def finishSkins(expected: ArtSnapshot): IO[Either[CommandError, Unit]] =
    transition { (before, _) =>
      Either.cond((before eq expected) && before.pendingSkins.nonEmpty,
        before.copy(pendingSkins = Set.empty) -> (), busy)
    }

  private[system] def finishCampus(expected: ArtSnapshot): IO[Either[CommandError, Unit]] =
    transition { (before, _) =>
      Either.cond((before eq expected) && before.pendingSkins.isEmpty && before.pendingCampus.nonEmpty,
        before.copy(pendingCampus = None) -> (), busy)
    }

  private[services] def beginClosing(zone: ZoneId): IO[Either[CommandError, Timestamp]] =
    transition { (before, now) =>
      before.status.get(zone).toRight(CommandError.NotFound("zone")).flatMap {
        case ZoneStatus.Open if !before.pending && before.reopening.isEmpty =>
          Right(before.copy(status = before.status.updated(zone, ZoneStatus.Closing(now))) -> now)
        case ZoneStatus.Open => Left(busy)
        case ZoneStatus.Closing(since) => Right(before -> since)
        case ZoneStatus.Closed(since) => Right(before -> since)
      }
    }

  private[services] def finishClosing(zone: ZoneId): IO[Either[CommandError, Unit]] =
    transition { (before, _) =>
      before.status.get(zone).toRight(CommandError.NotFound("zone")).flatMap {
        case ZoneStatus.Closing(since) =>
          Right(before.copy(status = before.status.updated(zone, ZoneStatus.Closed(since))) -> ())
        case ZoneStatus.Closed(_) => Right(before -> ())
        case ZoneStatus.Open => Left(busy)
      }
    }

  private[services] def beginReopening(
    zone: ZoneId, expected: ArtSnapshot
  ): IO[Either[CommandError, Timestamp]] =
    transition { (before, now) =>
      before.status.get(zone).toRight(CommandError.NotFound("zone")).flatMap {
        case ZoneStatus.Closed(_) if (before eq expected) && !before.pending && before.reopening.isEmpty =>
          Right(before.copy(reopening = Map(zone -> now)) -> now)
        case _ => Left(busy)
      }
    }

  private[services] def clearReopening(
    zone: ZoneId, expected: ArtSnapshot
  ): IO[Either[CommandError, Unit]] =
    transition { (before, _) =>
      Either.cond((before eq expected) && before.reopening.contains(zone),
        before.copy(reopening = before.reopening - zone) -> (), busy)
    }

  private[services] def reopen(zone: ZoneId, expected: ArtSnapshot)(
    installLandmarks: IO[Unit]
  ): IO[Either[CommandError, Unit]] =
    transition({ (before, _) =>
      before.status.get(zone).toRight(CommandError.NotFound("zone")).flatMap {
        case ZoneStatus.Closed(_) if (before eq expected) && !before.pending &&
            before.reopening.contains(zone) =>
          Right(before.copy(status = before.status.updated(zone, ZoneStatus.Open),
            reopening = before.reopening - zone) -> ())
        case ZoneStatus.Open if before eq expected => Right(before -> ())
        case _ => Left(busy)
      }
    }, installLandmarks)

  // A marker is shared by all readers of a slot. The packer may reuse it only after the last release.
  private def acquireFile(dir: Path): IO[Unit] =
    fileMutex.lock.use { _ =>
      readers.get.flatMap { counts =>
        val old = counts.getOrElse(dir, 0)
        val mark = if old == 0 then external(root =>
          Files.createDirectory(root.resolve(".reading-" + dir.getFileName))) else IO.unit
        mark *> readers.set(counts.updated(dir, old + 1))
      }
    }

  private def releaseFile(dir: Path): IO[Unit] =
    fileMutex.lock.use { _ =>
      readers.get.flatMap { counts =>
        val total = counts(dir)
        if total == 1 then
          external(root => Files.delete(root.resolve(".reading-" + dir.getFileName))) *>
            readers.set(counts - dir)
        else readers.set(counts.updated(dir, total - 1))
      }
    }

  private[system] def files(release: ReleaseId): Resource[IO, Option[Path]] =
    Resource.make(shared.use { _ =>
      read.flatMap { active =>
        val slot = Option.when(active.release == release)(active.directory)
        slot.traverse_(acquireFile).as(slot)
      }
    })(_.traverse_(releaseFile))

  private[system] def candidate(root: Path): Resource[IO, ArtControl.Pointer] =
    Resource.make {
      IO.raiseUnless(config.assetRoot.contains(root))(new IllegalArgumentException("Invalid root")) *>
        ArtControl.publishLock(root).use { _ =>
          IO.blocking {
            ArtControl.retry(root)
            ArtControl.candidate(root)
          }.onError(_ => IO.blocking(ArtControl.reject(root))).flatTap { candidate =>
            acquireFile(root.resolve(candidate.slot))
          }
        }
    }(candidate => releaseFile(root.resolve(candidate.slot)))

  private[system] def completeCandidate(
    root: Path, pointer: ArtControl.Pointer, success: Boolean
  ): IO[Unit] =
    ArtControl.publishLock(root).use { _ =>
      IO.blocking {
        if ArtControl.hasCandidate(root) && ArtControl.candidate(root) == pointer then
          if success then ArtControl.consume(root) else ArtControl.reject(root)
      }
    }

  private[system] def install(
    expected: ArtSnapshot, next: ArtSnapshot
  ): IO[Either[CommandError, ReleaseId]] =
    config.assetRoot match
      case None => IO.pure(Left(busy))
      case Some(root) =>
        ArtControl.publishLock(root).use { _ =>
          exclusive.use { _ =>
            read.flatMap { active =>
              if !(expected eq active) || active.pending || active.reopening.nonEmpty ||
                  next.directory == active.directory || active.school != next.school then
                IO.pure(Left(busy))
              else
                IO.blocking {
                  val pointer = ArtControl.candidate(root)
                  pointer.release == next.release && root.resolve(pointer.slot) == next.directory
                }.flatMap {
                  case false => IO.pure(Left(busy))
                  case true => commit(active, next).as(Right(next.release))
                }
            }
          }
        }

object ArtRuntime:
  private[system] def tightened(old: Option[SkinCatalog], next: SkinCatalog): Set[SkinId] =
    def restricted(c: SkinCatalog): Set[SkinId] =
      c.entries.collect {
        case SkinDefinition(skin, SkinAccess.Restricted) => skin.id
      }.toSet
    restricted(next) -- old.map(restricted).getOrElse(Set.empty[SkinId])

  private[system] def resource(config: AppConfig, initial: ArtSnapshot): Resource[IO, ArtRuntime] =
    Resource.eval {
      // FIFO acquisition stops new readers once a writer is queued.
      val permits = Int.MaxValue.toLong
      for
        _ <- IO(ArtControl.validate(initial))
        semaphore <- Semaphore[IO](permits)
        current <- Ref.of[IO, ArtSnapshot](initial)
        halted <- Ref.of[IO, Boolean](false)
        fileMutex <- Mutex[IO]
        readers <- Ref.of[IO, Map[Path, Int]](Map.empty)
        exclusive = Resource.makeFull[IO, Unit](poll =>
          poll(semaphore.acquireN(permits)))(_ => semaphore.releaseN(permits))
      yield new ArtRuntime(current, semaphore.permit, exclusive, config, halted, fileMutex, readers)
    }

  private def load(
    directory: Path, id: ReleaseId, control: Option[ArtControl.Active], tx: Transactions
  ): IO[ArtSnapshot] =
    def required[A](result: Either[CommandError, A]): IO[A] =
      IO.fromEither(result.leftMap(error => new IllegalStateException(s"Invalid asset package: $error")))
    for
      school <- IO.blocking(ArtFiles.verify(directory, id))
      campus <- tx.live(LoadCampusMessage(Some(directory))).flatMap(required)
      skins <- tx.live(LoadSkinCatalogMessage(directory.resolve("public/characters"))).flatMap(required)
      _ <- IO.blocking(ArtFiles.validate(directory, campus))
      now <- Clock[IO].realTimeInstant.map(Timestamp.fromInstant)
      initial = campus.zones.map { zone =>
        val status = if zone.initiallyOpen then ZoneStatus.Open else ZoneStatus.Closed(now)
        zone.id -> status
      }.toMap
      snapshot = ArtSnapshot(
        ArtIndex(id), campus, control.fold(initial)(_.zones), skins, directory,
        control.fold(tightened(None, skins))(_.skins), control.flatMap(_.campus),
        control.fold(Map.empty[ZoneId, Timestamp])(_.reopening), Some(school)
      )
      _ <- IO(ArtControl.validate(snapshot))
    yield snapshot

  private[services] def bootstrap(config: AppConfig, tx: Transactions): Resource[IO, ArtRuntime] =
    val initial = config.assetRoot match
      case None =>
        ArtFiles.embedded.evalMap { (dir, id) => load(dir, id, None, tx) }
      case Some(root) =>
        ArtControl.instance(root).evalMap { _ =>
          ArtControl.publishLock(root).use { _ =>
            for
              control <- IO.blocking(ArtControl.active(root))
              pointer <- IO.blocking(control.fold(ArtControl.candidate(root))(_.pointer))
              snapshot <- load(root.resolve(pointer.slot), pointer.release, control, tx)
              _ <- IO.blocking {
                if control.isEmpty then
                  require(ArtControl.active(root).isEmpty && ArtControl.candidate(root) == pointer,
                    "Candidate changed during initial installation")
                  ArtControl.write(root, snapshot)
                  ArtControl.sync(root)
                  ArtControl.consume(root)
              }
            yield snapshot
          }
        }
    initial.flatMap(snapshot => resource(config, snapshot))
