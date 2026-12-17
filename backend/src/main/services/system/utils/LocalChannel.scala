package services.system.utils

import cats.effect.{IO, Resource}
import cats.syntax.all.*
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, LinkOption, Path, StandardCopyOption}
import java.nio.file.attribute.{AclEntry, AclEntryFlag, AclEntryPermission, AclEntryType,
  AclFileAttributeView, FileAttribute, PosixFilePermissions, UserPrincipal}
import java.util.{EnumSet, UUID}
import scala.concurrent.duration.*
import scala.jdk.CollectionConverters.*
import scala.util.Using
import services.system.Main

/**
 * Atomic local requests and replies. The only transport is an account-private
 * directory in the selected deployment. No network address or HTTP endpoint.
 * Each server uses a fresh session ID so interrupted commands never replay.
 */
private[system] object LocalChannel:
  private val NoFollow = LinkOption.NOFOLLOW_LINKS
  private val OwnerOnly = PosixFilePermissions.fromString("rwx------")
  private val MaxBytes = 8192
  private val Session = """[0-9]+-[0-9a-f]{32}""".r
  private def uuid(): String = UUID.randomUUID().toString.replace("-", "")

  private def windowsPermissions(user: UserPrincipal): FileAttribute[java.util.List[AclEntry]] =
    val entry = AclEntry.newBuilder().setType(AclEntryType.ALLOW).setPrincipal(user)
      .setPermissions(EnumSet.allOf(classOf[AclEntryPermission]))
      .setFlags(AclEntryFlag.FILE_INHERIT, AclEntryFlag.DIRECTORY_INHERIT).build()
    new FileAttribute[java.util.List[AclEntry]]:
      def name(): String = "acl:acl"
      def value(): java.util.List[AclEntry] = java.util.Collections.singletonList(entry)

  private def directory(root: Path, create: Boolean): Path =
    require(Files.isDirectory(root, NoFollow), "Invalid asset root")
    val dir = root.resolve(".admin")
    val posix = Files.getFileStore(root).supportsFileAttributeView("posix")
    val user =
      if posix then
        // A container may run with a numeric uid and no passwd entry.
        val probe = Files.createTempFile(root, ".admin-owner-", ".tmp")
        try Files.getOwner(probe, NoFollow)
        finally Files.deleteIfExists(probe)
      else root.getFileSystem.getUserPrincipalLookupService
        .lookupPrincipalByName(System.getProperty("user.name"))
    if create && !Files.exists(dir, NoFollow) then
      if posix then Files.createDirectory(dir, PosixFilePermissions.asFileAttribute(OwnerOnly))
      else Files.createDirectory(dir, windowsPermissions(user))
    require(Files.isDirectory(dir, NoFollow) && Files.getOwner(dir, NoFollow) == user, "Invalid admin owner")
    if posix then
      require(Files.getPosixFilePermissions(dir, NoFollow) == OwnerOnly, "Unsafe admin permissions")
    else
      val acl = Files.getFileAttributeView(dir, classOf[AclFileAttributeView], NoFollow).getAcl.asScala
      require(acl.nonEmpty && acl.forall(a => a.principal() == user && a.`type`() == AclEntryType.ALLOW),
        "Unsafe admin ACL")
    dir

  private def write(path: Path, value: String): Unit =
    require(value.getBytes(UTF_8).length <= MaxBytes, "Command too long")
    val tmp = Files.createTempFile(path.getParent, "writing-", ".tmp")
    try
      Files.writeString(tmp, value, UTF_8)
      Files.move(tmp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
      ()
    finally Files.deleteIfExists(tmp)

  private def read(path: Path): String =
    require(Files.isRegularFile(path, NoFollow) &&
      Files.getOwner(path, NoFollow) == Files.getOwner(path.getParent, NoFollow), "Unexpected admin file")
    val bytes = Using.resource(Files.newInputStream(path, NoFollow))(_.readNBytes(MaxBytes + 1))
    require(bytes.length <= MaxBytes, "Command too long")
    new String(bytes, UTF_8)

  private def current(dir: Path): String =
    val key = read(dir.resolve("session"))
    require(Session.matches(key) && ProcessHandle.of(key.takeWhile(_ != '-').toLong).isPresent,
      "Server is offline")
    key

  private def pending(dir: Path, key: String): List[String] =
    Using.resource(Files.list(dir)) { stream =>
      stream.iterator().asScala.map(_.getFileName.toString)
        .filter(_.matches(s"$key-[0-9a-f]{32}[.]request")).map(_.stripSuffix(".request")).toList
    }

  private[system] def listen(root: Path)(
    run: LocalCommand => IO[Either[String, String]]
  ): Resource[IO, Unit] =
    Resource.make(IO.blocking {
      val dir = directory(root, create = true)
      val key = s"${ProcessHandle.current().pid()}-${uuid()}"
      write(dir.resolve("session"), key)
      (dir, key)
    }) { (dir, _) => IO.blocking(Files.deleteIfExists(dir.resolve("session"))).void }.flatMap { (dir, key) =>
      def handle(id: String): IO[Unit] =
        val request = dir.resolve(id + ".request")
        val decode = IO.blocking {
          require(directory(root, create = false) == dir && current(dir) == key, "Inactive admin session")
          val value = read(request)
          Files.delete(request)
          LocalCommand.parse(value.split(" ", -1).toList)
        }
        decode.flatMap {
          case Left(error) => IO.pure(Left(error))
          case Right(cmd) => run(cmd)
        }.handleError(_ => Left("Command failed")).flatMap { result =>
          IO.blocking(write(dir.resolve(id + ".reply"), result.fold("ERR " + _, "OK " + _)))
        }

      val process = IO.blocking(pending(dir, key)).flatMap(_.traverse_(handle))
      (IO.sleep(250.millis) *> Main.supervise("local admin", process)).foreverM.background.void
    }

  private[system] def submit(root: Path, cmd: LocalCommand): IO[Either[String, String]] =
    Resource.make(IO.blocking {
      val dir = directory(root, create = false)
      val key = current(dir)
      val id = s"$key-${uuid()}"
      val request = dir.resolve(id + ".request")
      val reply = dir.resolve(id + ".reply")
      write(request, LocalCommand.write(cmd))
      (request, reply, key)
    }) { (request, reply, _) =>
      IO.blocking {
        Files.deleteIfExists(request)
        Files.deleteIfExists(reply)
        ()
      }
    }.use { (_, reply, key) =>
      def await: IO[Either[String, String]] = IO.blocking {
        if Files.exists(reply, NoFollow) then
          val value = read(reply)
          Some(Either.cond(value.startsWith("OK "), value.drop(3), value.stripPrefix("ERR ")))
        else
          require(current(reply.getParent) == key, "Server restarted")
          None
      }.flatMap {
        case Some(result) => IO.pure(result)
        case None => IO.sleep(150.millis) *> IO.defer(await)
      }
      await.timeout(10.minutes)
    }
