package ahc.infrastructure

import cats.effect.{IO, Resource}
import com.zaxxer.hikari.HikariConfig
import doobie.Transactor
import doobie.hikari.HikariTransactor
import org.flywaydb.core.Flyway

object Database: // [FROZEN]
  def resource(config: DbConfig): Resource[IO, Transactor[IO]] =
    Resource.eval(IO.blocking {
      Flyway.configure().dataSource(config.url, config.user, config.password)
        .locations("classpath:db/migration").validateOnMigrate(true).cleanDisabled(true).load().migrate()
    }).flatMap { _ =>
      val pool = new HikariConfig()
      pool.setJdbcUrl(config.url)
      pool.setUsername(config.user)
      pool.setPassword(config.password)
      pool.setMaximumPoolSize(10)
      HikariTransactor.fromHikariConfig[IO](pool)
    }
