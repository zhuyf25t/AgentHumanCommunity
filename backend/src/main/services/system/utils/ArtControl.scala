package services.system.utils

import cats.effect.{IO, Resource}
import cats.syntax.all.*
import io.circe.{Decoder, Json, JsonObject}
import io.circe.syntax.*
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{FileAlreadyExistsException, Files, LinkOption, Path, StandardCopyOption, StandardOpenOption}
import scala.concurrent.duration.*
import scala.util.Using
import services.profile.objects.{SkinAccess, SkinDefinition, SkinId}
import services.system.objects.{ArtSnapshot, ReleaseId, Timestamp}
import services.world.objects.{SceneId, ZoneId, ZoneStatus}

/** Disk control records. Only the JVM owning the file lock may change active.json. */
private[system] object ArtControl:
  final case class Pointer(slot: String, release: ReleaseId):
    require(slot == "a" || slot == "b", "Invalid asset slot")

  final case class Active(
    pointer: Pointer, zones: Map[ZoneId, ZoneStatus], skins: Set[SkinId],
    campus: Option[Map[SceneId, ZoneId]], reopening: Map[ZoneId, Timestamp]
  )

  private val noFollow = LinkOption.NOFOLLOW_LINKS

  private def check[A](result: Either[String, A]): A =
    result.fold(reason => throw new IllegalArgumentException(reason), identity)

  private def record(value: Json, fields: String*): JsonObject =
    val obj = value.asObject.getOrElse(throw new IllegalArgumentException("Expected control record"))
    require(fields.toSet == obj.keys.toSet, "Unexpected control record fields")
    obj

  private def field[A: Decoder](json: Json, key: String): A =
    json.hcursor.get[A](key).fold(throw _, identity)

  private def pointer(json: Json): Pointer =
    Pointer(field[String](json, "slot"), field[ReleaseId](json, "release"))

  private def status(json: Json): ZoneStatus =
    field[String](json, "kind") match
      case "Open" =>
        record(json, "kind")
        ZoneStatus.Open
      case kind @ ("Closing" | "Closed") =>
        record(json, "kind", "since")
        val time = field[Timestamp](json, "since")
        if kind == "Closing" then ZoneStatus.Closing(time) else ZoneStatus.Closed(time)
      case _ => throw new IllegalArgumentException("Unknown zone status")

  private def encodeStatus(value: ZoneStatus): Json = value match
    case ZoneStatus.Open => Json.obj("kind" -> "Open".asJson)
    case ZoneStatus.Closing(at) => Json.obj("kind" -> "Closing".asJson, "since" -> at.asJson)
    case ZoneStatus.Closed(at) => Json.obj("kind" -> "Closed".asJson, "since" -> at.asJson)

  private def decodeActive(json: Json): Active =
    record(json, "slot", "release", "zones", "pending")
    val zones = field[Map[String, Json]](json, "zones").map { (key, state) =>
      check(ZoneId.parse(key)) -> status(state)
    }
    val initial = Active(pointer(json), zones, Set.empty, None, Map.empty)
    field[List[Json]](json, "pending").foldLeft(initial) { (state, item) =>
      field[String](item, "kind") match
        case "ReconcileSkins" =>
          record(item, "kind", "skins")
          val list = field[List[SkinId]](item, "skins")
          require(state.skins.isEmpty && list.nonEmpty && list.distinct.size == list.size,
            "Invalid skin recovery work")
          state.copy(skins = list.toSet)
        case "ReconcileCampus" =>
          record(item, "kind", "scenes")
          require(state.campus.isEmpty, "Duplicate campus recovery work")
          val mapping = field[Map[String, ZoneId]](item, "scenes").map { (key, zone) =>
            check(SceneId.parse(key)) -> zone
          }
          state.copy(campus = Some(mapping))
        case "Reopen" =>
          record(item, "kind", "zone", "at")
          val zone = field[ZoneId](item, "zone")
          val at = field[Timestamp](item, "at")
          require(!state.reopening.contains(zone), "Duplicate reopening work")
          state.copy(reopening = state.reopening.updated(zone, at))
        case _ => throw new IllegalArgumentException("Unknown recovery work")
    }

  private def encodeActive(value: Active): Json =
    val skins = Option.when(value.skins.nonEmpty)(Json.obj(
      "kind" -> "ReconcileSkins".asJson, "skins" -> value.skins.toList.sortBy(_.toString).asJson))
    val campus = value.campus.map { scenes =>
      Json.obj("kind" -> "ReconcileCampus".asJson,
        "scenes" -> Json.fromFields(scenes.map((id, zone) => id.toString -> zone.asJson)))
    }
    val reopen = value.reopening.toList.sortBy(_._1.toString).map { (id, at) =>
      Json.obj("kind" -> "Reopen".asJson, "zone" -> id.asJson, "at" -> at.asJson)
    }
    Json.obj(
      "slot" -> value.pointer.slot.asJson, "release" -> value.pointer.release.asJson,
      "zones" -> Json.fromFields(value.zones.map((id, state) => id.toString -> encodeStatus(state))),
      "pending" -> (skins.toList ++ campus.toList ++ reopen).asJson
    )

  private[system] def validate(snapshot: ArtSnapshot): Unit =
    val zones = snapshot.campus.zones
    require(zones.size == snapshot.status.size && zones.map(_.id).toSet == snapshot.status.keySet,
      "Control zones do not match campus")
    val restricted = snapshot.skins.entries.collect {
      case SkinDefinition(skin, SkinAccess.Restricted) => skin.id
    }.toSet
    require(snapshot.pendingSkins.subsetOf(restricted), "Recovery references an unrestricted skin")
    require(!snapshot.pending || snapshot.reopening.isEmpty, "Conflicting maintenance operations")
    snapshot.reopening.foreach { (zone, at) =>
      require(snapshot.status.get(zone).exists {
        case ZoneStatus.Closed(since) => !at.isBefore(since)
        case _ => false
      }, "Invalid reopening state")
    }
    snapshot.pendingCampus.foreach(_.values.foreach { zone =>
      require(snapshot.status.get(zone).forall {
        case ZoneStatus.Closed(_) => true
        case _ => false
      }, "Recovery references a zone that is still in use")
    })
    zones.foreach { zone =>
      if snapshot.status(zone.id).isOpen then
        require(snapshot.campus.scenes.get(zone.outdoor).exists(_.zoneId == zone.id),
          "Open zone has no outdoor map")
    }

  private[system] def state(snapshot: ArtSnapshot): Active =
    Active(Pointer(snapshot.directory.getFileName.toString, snapshot.release), snapshot.status,
      snapshot.pendingSkins, snapshot.pendingCampus, snapshot.reopening)

  private[system] def active(root: Path): Option[Active] =
    val file = root.resolve("active.json")
    if Files.notExists(file, noFollow) then None
    else Some(decodeActive(ArtFiles.read[Json](file)))

  private[system] def candidate(root: Path): Pointer =
    val raw = ArtFiles.read[Json](root.resolve("candidate.json"))
    record(raw, "slot", "release")
    pointer(raw)

  private[system] def hasCandidate(root: Path): Boolean =
    Files.exists(root.resolve("candidate.json"), noFollow)

  private def move(from: Path, to: Path): Unit =
    Files.move(from, to, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    ()

  private[system] def retry(root: Path): Unit =
    val rejected = root.resolve("rejected.json")
    if !hasCandidate(root) && Files.isRegularFile(rejected, noFollow) then
      move(rejected, root.resolve("candidate.json"))

  private[system] def reject(root: Path): Unit =
    if hasCandidate(root) then move(root.resolve("candidate.json"), root.resolve("rejected.json"))

  private[system] def consume(root: Path): Unit =
    Files.deleteIfExists(root.resolve("candidate.json"))
    Files.deleteIfExists(root.resolve("rejected.json"))
    ()

  /** Atomic rename is the commit point. Flush the parent on platforms supporting directory fsync. */
  private[system] def write(root: Path, next: ArtSnapshot): Unit =
    val temp = Files.createTempFile(root, ".active-", ".tmp")
    try
      val bytes = ByteBuffer.wrap(encodeActive(state(next)).noSpacesSortKeys.getBytes(UTF_8))
      Using.resource(FileChannel.open(temp, StandardOpenOption.WRITE, noFollow)) { channel =>
        while bytes.hasRemaining do channel.write(bytes)
        channel.force(true)
      }
      move(temp, root.resolve("active.json"))
    finally Files.deleteIfExists(temp)

  private[system] def sync(root: Path): Unit =
    if java.io.File.separatorChar != '\\' then
      Using.resource(FileChannel.open(root, StandardOpenOption.READ))(_.force(true))

  /** Match packAssets.mjs. A newly created lock with no pid yet always belongs to its writer. */
  private[system] def publishLock(root: Path): Resource[IO, Unit] =
    val lock = root.resolve(".publish-lock")
    val pid = lock.resolve("pid")
    def unlock: IO[Unit] = IO.blocking {
      Files.deleteIfExists(pid)
      Files.delete(lock)
    }
    def acquire(attempts: Int): IO[Unit] =
      IO.blocking(Files.createDirectory(lock)).attempt.flatMap {
        case Right(_) =>
          IO.blocking(Files.writeString(pid, ProcessHandle.current().pid().toString,
            StandardOpenOption.CREATE_NEW)).void.onError(_ => unlock)
        case Left(_: FileAlreadyExistsException) if attempts > 0 =>
          IO.sleep(25.millis) *> IO.defer(acquire(attempts - 1))
        case Left(problem) => IO.raiseError(problem)
      }
    Resource.make(acquire(200))(_ => unlock)

  private[system] def instance(root: Path): Resource[IO, Unit] =
    Resource.fromAutoCloseable(IO.blocking {
      require(root.isAbsolute && root.normalize == root && Files.isDirectory(root, noFollow),
        "Invalid external asset root")
      FileChannel.open(root.resolve(".runtime.lock"), StandardOpenOption.CREATE,
        StandardOpenOption.WRITE, noFollow)
    }).evalMap { channel =>
      IO.blocking {
        require(Option(channel.tryLock()).nonEmpty, "Another instance owns the asset root")
        // Only the owner can have live streams. Remove the previous process's abandoned leases.
        List("a", "b").foreach { name =>
          Files.deleteIfExists(root.resolve(s".reading-$name"))
        }
        val lock = root.resolve(".publish-lock")
        val pid = lock.resolve("pid")
        if Files.isDirectory(lock, noFollow) && Files.isRegularFile(pid, noFollow) then
          val previous = Files.readString(pid).trim.toLongOption.filter(_ > 0)
          if previous.exists(id => ProcessHandle.of(id).isEmpty) then
            Files.deleteIfExists(pid)
            Files.deleteIfExists(lock)
      }
    }
