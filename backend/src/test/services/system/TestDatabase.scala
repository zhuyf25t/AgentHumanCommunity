package services.system

import cats.effect.{IO, Resource}
import java.nio.file.{Files, Path}
import scala.jdk.CollectionConverters.*
import scala.util.Using
import services.system.api.Transactions
import services.system.objects.DbConfig
import services.system.utils.{Database, LanDatabase}

/** Every acquisition owns one new directory and a private loopback-only PostgreSQL.
  * Does not read a configured JDBC URL, environment password, or LAN save directory.
  */
private[services] object TestDatabase:
  private[system] def directory: Resource[IO, Path] =
    Resource.make(IO.blocking(Files.createTempDirectory("ahc-tp-test-").toRealPath())) { root =>
      IO.blocking {
        val owned = Using.resource(Files.walk(root))(_.iterator().asScala.toVector)
        owned.sortBy(_.getNameCount).reverse.foreach(Files.delete)
      }
    }

  def fresh: Resource[IO, DbConfig] =
    directory.flatMap(root => LanDatabase.resource(root, reset = false))

  def initialized: Resource[IO, (DbConfig, Transactions)] =
    for
      config <- fresh
      pool <- Database.resource(config)
      tx <- Transactions.resource(pool)
    yield (config, tx)

  def isolated: Resource[IO, Transactions] = initialized.map(_._2)
