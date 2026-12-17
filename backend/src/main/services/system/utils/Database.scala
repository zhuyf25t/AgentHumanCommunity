package services.system.utils

import cats.effect.{IO, Resource}
import com.zaxxer.hikari.{HikariConfig, HikariDataSource}
import javax.sql.DataSource
import org.flywaydb.core.Flyway
import services.system.objects.DbConfig
import scala.util.Using

/** Flyway is the only initializer used during normal startup. */
private[system] object Database:
  private[system] def resource(config: DbConfig): Resource[IO, DataSource] =
    Resource.fromAutoCloseable(IO.blocking {
      val settings = new HikariConfig()
      settings.setJdbcUrl(config.url)
      settings.setUsername(config.user)
      settings.setPassword(config.password)
      settings.setDriverClassName("org.postgresql.Driver")
      settings.setMaximumPoolSize(12)
      settings.setMinimumIdle(1)
      settings.setTransactionIsolation("TRANSACTION_READ_COMMITTED")
      new HikariDataSource(settings)
    }).evalTap { pool =>
      IO.blocking {
        val flyway = Flyway.configure(getClass.getClassLoader)
          .locations("classpath:db/migration")
          .failOnMissingLocations(true)
          .validateOnMigrate(true)
          .cleanDisabled(true)
          .dataSource(pool)
          .load()
        flyway.migrate()
        require(flyway.info().current() != null, "Missing database migration")
      }
    }

  private[system] def health(pool: DataSource): IO[Boolean] =
    IO.blocking(Using.resource(pool.getConnection)(_.isValid(2))).handleError(_ => false)
