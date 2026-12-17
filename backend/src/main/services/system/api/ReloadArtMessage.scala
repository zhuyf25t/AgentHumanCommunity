package services.system.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json
import java.nio.file.Path
import org.slf4j.LoggerFactory
import services.chat.objects.ConversationId
import services.profile.api.{LoadSkinCatalogMessage, ReconcileSkinsMessage}
import services.profile.objects.SkinId
import services.realtime.api.{NotifyCampusMessage, RealtimeRuntime}
import services.social.api.{MaintainCirclesMessage, SocialRuntime}
import services.social.objects.CircleMaintenance
import services.system.objects.*
import services.system.utils.{ArtControl, ArtFiles}
import services.world.api.{LoadCampusMessage, ReloadCampusMessage, WorldRuntime}
import services.world.objects.{SceneId, ZoneId}

/** Local maintenance only. The server serializes this plan, recovery and administrative grants. */
final case class ReloadArtMessage(root: Path)
    (using art: ArtRuntime, world: WorldRuntime, social: SocialRuntime, realtime: RealtimeRuntime,
      locks: KeyedLocks[ConversationId], tx: Transactions)
    extends APIMessage[Either[CommandError, ReleaseId]] with LiveCapable:
  private val logger = LoggerFactory.getLogger(getClass)
  private val invalid = CommandError.Invalid("assets", "Invalid release package")

  override def plan(connection: Connection): IO[Either[CommandError, ReleaseId]] =
    (for
      _ <- EitherT(recover)
      base <- EitherT.liftF[IO, CommandError, ArtSnapshot](art.read)
      result <- EitherT(install(connection, base))
      _ <- EitherT(recover)
    yield result).value

  private def install(
    connection: Connection, base: ArtSnapshot
  ): IO[Either[CommandError, ReleaseId]] =
    art.candidate(root).use { pointer =>
      val dir = root.resolve(pointer.slot)
      val result: IO[Either[CommandError, ReleaseId]] =
        IO.blocking(ArtFiles.verify(dir, pointer.release)).flatMap { campus =>
          if !base.school.contains(campus) then IO.pure(Left(invalid))
          else if pointer.release == base.release then IO.pure(Right(base.release))
          else reload(connection, base, pointer.release, dir)
        }
      result.attempt.flatMap {
        case Left(problem) =>
          art.completeCandidate(root, pointer, success = false) *> IO.raiseError(problem)
        case Right(value) =>
          art.completeCandidate(root, pointer, value.isRight).as(value)
      }
    }.handleErrorWith { error =>
      IO(logger.warn(s"Asset candidate rejected (${error.getClass.getSimpleName})")).as(Left(invalid))
    }

  // Row and display name may change. Stable skin IDs must remain with the original series ID.
  private def series(directory: Path): Map[SkinId, String] =
    def field[A: io.circe.Decoder](value: Json, name: String): A =
      value.hcursor.get[A](name).fold(throw _, identity)
    val index = ArtFiles.read[Json](directory.resolve("public/characters/characters.json"))
    field[List[Json]](index, "series").flatMap { group =>
      val id = field[String](group, "id")
      field[List[Json]](group, "skins").map(skin => field[SkinId](skin, "id") -> id)
    }.toMap

  private def reload(
    connection: Connection, base: ArtSnapshot, id: ReleaseId, dir: Path
  ): IO[Either[CommandError, ReleaseId]] =
    (for
      campus <- EitherT(LoadCampusMessage(Some(dir)).plan(connection))
      comparison = ReloadCampusMessage(base, campus)
      statuses <- EitherT(comparison.plan(connection))
      skins <- EitherT(LoadSkinCatalogMessage(dir.resolve("public/characters")).plan(connection))
      _ <- EitherT.liftF[IO, CommandError, Unit](IO.blocking {
        ArtFiles.validate(dir, campus)
        val candidate = series(dir)
        require(series(base.directory).forall((skin, group) => candidate.get(skin).contains(group)),
          "Removed or reassigned skin ID")
      })
      next = ArtSnapshot(ArtIndex(id), campus, statuses, skins, dir,
        ArtRuntime.tightened(Some(base.skins), skins), Some(comparison.touchedScenes),
        school = base.school)
      installed <- EitherT(art.install(base, next))
    yield installed).value

  private[system] def reconcileSkins(
    active: ArtSnapshot
  ): IO[Either[CommandError, Unit]] =
    if active.pendingSkins.isEmpty then IO.pure(Right(()))
    else (for
      _ <- EitherT(art.verifyActive(active))
      _ <- EitherT(tx.run(ReconcileSkinsMessage(active.skins, active.pendingSkins)))
      _ <- EitherT(art.finishSkins(active))
    yield ()).value

  private def reconcileCircles(
    scenes: Map[SceneId, ZoneId]
  ): EitherT[IO, CommandError, Unit] =
    scenes.toList.sortBy(_._1.toString).flatTraverse { (scene, zone) =>
      EitherT(tx.run(ListArtCirclesMessage(scene))).map(_.map(id => id -> zone))
    }.flatMap { circles =>
      circles.distinctBy(_._1).sortBy(_._1.toString).traverse_ { (circle, originalZone) =>
        EitherT(tx.run(MaintainCirclesMessage(circle, CircleMaintenance.Reconcile(originalZone)))).void
      }
    }

  /** Resume committed work before checking any candidate, including a retry of the same release. */
  private[system] def recover: IO[Either[CommandError, Unit]] =
    (for
      before <- EitherT.liftF[IO, CommandError, ArtSnapshot](art.read)
      _ <- EitherT(reconcileSkins(before))
      active <- EitherT.liftF[IO, CommandError, ArtSnapshot](art.read)
      _ <- active.pendingCampus match
        case None => EitherT.rightT[IO, CommandError](())
        case Some(scenes) =>
          for
            _ <- EitherT(art.verifyActive(active))
            _ <- reconcileCircles(scenes)
            _ <- EitherT(tx.live(NotifyCampusMessage()))
            _ <- EitherT(art.finishCampus(active))
          yield ()
    yield ()).value
