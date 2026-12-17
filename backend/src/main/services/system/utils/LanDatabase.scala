package services.system.utils

import cats.effect.{IO, Resource}
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres
import java.nio.channels.{FileChannel, OverlappingFileLockException}
import java.nio.file.{Files, LinkOption, Path, StandardOpenOption}
import java.time.Duration
import java.util.UUID
import scala.util.Using
import services.system.objects.DbConfig

/** The root owns server.lock, pgdata and any explicitly requested backups. */
private[system] object LanDatabase:
  private def prepare(root: Path, reset: Boolean): Path =
    val data = root.resolve("pgdata")
    if Files.exists(data, LinkOption.NOFOLLOW_LINKS) then
      require(!Files.isSymbolicLink(data) && data.toRealPath() == data &&
        Files.isDirectory(data), "Unsafe local data directory")
      val empty = Using.resource(Files.list(data))(_.findAny().isEmpty)
      require(empty || Files.isRegularFile(data.resolve("PG_VERSION"), LinkOption.NOFOLLOW_LINKS),
        "Unrecognized local PostgreSQL directory")
      val pidFile = data.resolve("postmaster.pid")
      if Files.exists(pidFile, LinkOption.NOFOLLOW_LINKS) then
        require(Files.isRegularFile(pidFile, LinkOption.NOFOLLOW_LINKS), "Invalid database PID file")
        val pid = Using.resource(Files.lines(pidFile))(_.findFirst().orElse("")).toLongOption
        require(pid.exists(n => n > 0 && !ProcessHandle.of(n).isPresent),
          "The local PostgreSQL cluster may still be running")
      if reset && !empty then
        Files.move(data, root.resolve(s"pgdata.backup-${UUID.randomUUID()}"))
    data

  private[system] def resource(root: Path, reset: Boolean): Resource[IO, DbConfig] =
    for
      base <- Resource.eval(IO.blocking {
        val dir = Files.createDirectories(root.toAbsolutePath.normalize())
        require(!Files.isSymbolicLink(dir) && dir.toRealPath() == dir, "Unsafe LAN database root")
        dir
      })
      channel <- Resource.fromAutoCloseable(IO.blocking {
        FileChannel.open(base.resolve("server.lock"), StandardOpenOption.CREATE,
          StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS)
      })
      _ <- Resource.fromAutoCloseable(IO.blocking {
        val lock = try Option(channel.tryLock())
                   catch case _: OverlappingFileLockException => None
        lock.getOrElse(throw new IllegalStateException("LAN database is already in use"))
      })
      server <- Resource.fromAutoCloseable(IO.blocking {
        val data = prepare(base, reset)
        EmbeddedPostgres.builder()
          .setDataDirectory(data)
          .setCleanDataDirectory(false)
          .setRegisterShutdownHook(false)
          .setPGStartupWait(Duration.ofSeconds(60))
          .setLocaleConfig("locale", "C")
          .setServerConfig("listen_addresses", "127.0.0.1")
          .setServerConfig("log_error_verbosity", "terse")
          .setServerConfig("synchronous_commit", "on")
          .setServerConfig("fsync", "on")
          .start()
      })
    yield DbConfig(s"jdbc:postgresql://127.0.0.1:${server.getPort}/postgres", "postgres", "")
