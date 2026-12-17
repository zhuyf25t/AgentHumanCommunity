package services.system.utils

import cats.effect.{IO, Resource}
import io.circe.Decoder
import io.circe.derivation.ConfiguredDecoder
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, LinkOption, Path}
import java.security.MessageDigest
import java.util.HexFormat
import scala.jdk.CollectionConverters.*
import scala.util.Using
import services.system.objects.{JsonConventions, ReleaseId}
import services.world.objects.{Campus, SceneId}

/** All synchronous operations here run in an IO.blocking region. */
private[system] object ArtFiles:
  private final case class Entry(path: String, length: Long, sha256: String)
  private final case class Manifest(campus: String, release: ReleaseId, files: List[Entry])
  private given Decoder[Long] = JsonConventions.safeLong(0)
  private given Decoder[Entry] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Entry])
  private given Decoder[Manifest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Manifest])
  private val common = Set(
    "campus.json", "ATTRIBUTION.md",
    "public/characters/characters.png", "public/characters/characters.json",
    "public/atlas/campus.png", "public/atlas/regions.json"
  )
  private val layers = Set("ground.png", "foreground.png", "map.tmj", "portals.json", "inspect.json")
  private val noFollow = LinkOption.NOFOLLOW_LINKS

  private[system] def approved(relative: String): Boolean =
    common(relative) || (relative.split("/", -1).toList match
      case "scenes" :: scene :: "map.tmj" :: Nil => SceneId.parse(scene).isRight
      case "public" :: "scenes" :: scene :: file :: Nil =>
        SceneId.parse(scene).isRight && layers(file)
      case _ => false)

  private[system] def regular(root: Path, file: Path): Boolean =
    val relative = root.relativize(file)
    val chain = relative.iterator.asScala.scanLeft(root)((dir, name) => dir.resolve(name)).toList
    file.startsWith(root) && file.normalize == file &&
      chain.init.forall(path => Files.isDirectory(path, noFollow)) &&
      Files.isRegularFile(file, noFollow)

  private[system] def read[A: Decoder](file: Path): A =
    require(Files.isRegularFile(file, noFollow), s"Missing or unsafe file: $file")
    JsonConventions.decodeStrict[A](Files.readString(file, UTF_8)).fold(throw _, identity)

  private def manifestAt(file: Path): Manifest =
    val data = read[Manifest](file)
    require(data.campus.matches("[a-z0-9]+(-[a-z0-9]+)*"), "Invalid campus code")
    val paths = data.files.map(_.path)
    require(paths.distinct.size == paths.size && paths.forall(approved), "Duplicate or unknown file")
    require(common.subsetOf(paths.toSet), "Incomplete package")
    require(data.files.forall(_.sha256.matches("[0-9a-f]{64}")), "Invalid file digest")
    data

  private def digest(path: Path): String =
    val hash = MessageDigest.getInstance("SHA-256")
    Using.resource(Files.newInputStream(path, noFollow)) { in =>
      val buf = new Array[Byte](65536)
      var count = in.read(buf)
      while count >= 0 do
        hash.update(buf, 0, count)
        count = in.read(buf)
    }
    HexFormat.of.formatHex(hash.digest())

  private[system] def verify(directory: Path, id: ReleaseId): String =
    require(Files.isDirectory(directory, noFollow), "Missing or unsafe slot")
    val data = manifestAt(directory.resolve("manifest.json"))
    require(data.release == id, "Mismatched package identifier")
    val paths = data.files.map(_.path).toSet + "manifest.json"
    val folders = paths.flatMap(path =>
      val parts = path.split("/").toList
      parts.inits.drop(1).map(_.mkString("/")))
    Using.resource(Files.walk(directory)) { walk =>
      val found = walk.iterator.asScala.filter(_ != directory).flatMap { file =>
        val name = directory.relativize(file).iterator.asScala.mkString("/")
        if Files.isDirectory(file, noFollow) then
          require(folders(name), s"Unexpected directory: $name")
          None
        else
          require(regular(directory, file), s"Unsafe file: $name")
          Some(name)
      }.toSet
      require(found == paths, "Manifest does not match slot contents")
    }

    val hash = MessageDigest.getInstance("SHA-256")
    def writeField(value: String): Unit =
      val bytes = value.getBytes(UTF_8)
      hash.update(ByteBuffer.allocate(4).putInt(bytes.length).array())
      hash.update(bytes)
    writeField(data.campus)
    data.files.sortBy(_.path).foreach { entry =>
      val file = directory.resolve(entry.path)
      require(Files.size(file) == entry.length && digest(file) == entry.sha256,
        s"Digest mismatch: ${entry.path}")
      writeField(entry.path)
      writeField(entry.length.toString)
      writeField(entry.sha256)
    }
    val computed = ReleaseId.parse("rel-" + HexFormat.of.formatHex(hash.digest()))
    require(computed.contains(id), "Incorrect release digest")
    data.campus

  private[system] def validate(directory: Path, campus: Campus): Unit =
    val expected = common ++ campus.scenes.keys.flatMap { scene =>
      layers.map(file => s"public/scenes/$scene/$file") + s"scenes/$scene/map.tmj"
    }
    val all = manifestAt(directory.resolve("manifest.json")).files.map(_.path).toSet
    require(expected == all, "Unexpected or missing scene files")
    ArtImages.validate(directory.resolve("public"), campus)

  /** Extract only approved resources. Works both in a jar and in the development classpath. */
  private[system] def embedded: Resource[IO, (Path, ReleaseId)] =
    Resource.make(IO.blocking(Files.createTempDirectory("ahc-art-"))) { dir =>
      IO.blocking {
        Using.resource(Files.walk(dir)) { stream =>
          stream.iterator.asScala.toList.reverse.foreach(file => Files.delete(file))
        }
      }
    }.evalMap { dir =>
      IO.blocking {
        def copy(name: String): Path =
          val target = dir.resolve(name)
          Files.createDirectories(target.getParent)
          val source = Option(ArtFiles.getClass.getResourceAsStream("/lan/assets/staging/" + name))
            .getOrElse(throw new IllegalStateException(s"Missing embedded asset: $name"))
          Using.resource(source)(in => Files.copy(in, target))
          target
        val data = manifestAt(copy("manifest.json"))
        data.files.foreach(file => copy(file.path))
        dir -> data.release
      }
    }
