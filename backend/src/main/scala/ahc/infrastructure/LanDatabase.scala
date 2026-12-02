package ahc.infrastructure

import cats.effect.{IO, Resource}
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres

import java.nio.channels.FileChannel
import java.nio.file.{Files, LinkOption, Path, StandardOpenOption}
import scala.jdk.CollectionConverters.*
import scala.util.Using

/** Preserve the cluster across launches; the outer lock also protects the reset/start boundary. */
object LanDatabase:
  private def resetCluster(directory: Path): Unit =
    if Files.exists(directory, LinkOption.NOFOLLOW_LINKS) then
      require(!Files.isSymbolicLink(directory) && directory.toRealPath() == directory,
        s"数据目录不是试玩包的本地目录：$directory")
      val empty = Using.resource(Files.list(directory))(_.findAny().isEmpty)
      require(empty || Files.isRegularFile(directory.resolve("PG_VERSION")), s"无法识别 PostgreSQL 数据目录：$directory")
      val pidFile = directory.resolve("postmaster.pid")
      if Files.exists(pidFile) then
        val pid = Using.resource(Files.lines(pidFile))(_.findFirst().orElse("")).toLongOption
        require(!pid.exists(n => n > 0 && ProcessHandle.of(n).isPresent), "数据库进程仍在运行，请先关服。")
      Using.resource(Files.walk(directory)) { entries =>
        val checked = entries.iterator().asScala.map { entry =>
          require(!Files.isSymbolicLink(entry) && entry.toRealPath() == entry, s"数据库目录内存在链接：$entry")
          entry
        }.toVector
        checked.sortBy(_.getNameCount).reverse.foreach(Files.delete)
      }

  def resource(reset: Boolean): Resource[IO, DbConfig] =
    for
      home <- Resource.eval(IO.blocking {
        val userDir = Path.of(sys.props("user.home")).toRealPath()
        val root = userDir.resolve(".ahc-lan")
        Files.createDirectories(root)
        require(root.toRealPath() == root, s"试玩数据目录不能是链接：$root")
        root
      })
      channel <- Resource.fromAutoCloseable(IO.blocking(FileChannel.open(home.resolve("server.lock"),
        StandardOpenOption.CREATE, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS)))
      _ <- Resource.fromAutoCloseable(IO.blocking(Option(channel.tryLock()).getOrElse(
        throw IllegalStateException("试玩服正在运行。请先回到开服窗口按 Ctrl+C 关服。"))))
      directory = home.resolve("pgdata")
      pg <- Resource.fromAutoCloseable(IO.blocking {
        if reset then resetCluster(directory)
        if Files.exists(directory, LinkOption.NOFOLLOW_LINKS) then
          require(directory.toRealPath() == directory, s"试玩数据库不能是链接：$directory")
        EmbeddedPostgres.builder().setDataDirectory(directory).setCleanDataDirectory(false)
          .setRegisterShutdownHook(false).setPGStartupWait(java.time.Duration.ofSeconds(60)).setLocaleConfig("locale", "C")
          .setServerConfig("listen_addresses", "127.0.0.1").setServerConfig("synchronous_commit", "on")
          .setServerConfig("fsync", "on").start()
      })
      _ <- Resource.eval(IO.println(s"内嵌 PostgreSQL 已就绪，数据目录：$directory"))
    yield DbConfig(s"jdbc:postgresql://127.0.0.1:${pg.getPort}/postgres", "postgres", "")
