package ahc.infrastructure

import cats.effect.{IO, Resource}
import com.zaxxer.hikari.HikariConfig
import doobie.Transactor
import doobie.hikari.HikariTransactor
import org.flywaydb.core.Flyway

import java.sql.{DriverManager, Statement}
import java.util.UUID
import scala.util.Using

/** A private migrated schema and the same ten-connection limit as Database.resource. */
private[ahc] object TestDatabase:
  def isolated: Resource[IO, Transactor[IO]] = Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_test_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](run: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
        Using.resource(conn.createStatement())(run)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).flatMap { _ =>
      // Existing suites take this lock while Flyway installs the shared citext extension.
      Resource.eval(admin { st =>
        st.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
      }).flatMap { _ =>
        val separator = if db.url.contains("?") then "&" else "?"
        val pool = new HikariConfig
        pool.setJdbcUrl(s"${db.url}${separator}currentSchema=$schema,public")
        pool.setUsername(db.user)
        pool.setPassword(db.password)
        pool.setMaximumPoolSize(10)
        HikariTransactor.fromHikariConfig[IO](pool)
      }
    }
  }
