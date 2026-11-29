package ahc.infrastructure

import cats.effect.IO
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway

import java.sql.{DriverManager, SQLException, Statement}
import scala.util.Using

class MigrationSpec extends CatsEffectSuite:
  private val expectedTables = Set("accounts", "human_sessions", "agent_links", "pairing_codes", "player_cards",
    "avatars", "conversations", "messages", "conversation_reads", "friendships", "invitations",
    "circles", "circle_members", "groups", "group_members", "blocks")

  test("V1 creates all tables and enforces circle, message, friendship and invitation invariants") {
    AppConfig.load.flatMap { config => IO.blocking {
      val db = config.db
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
        Using.resource(conn.createStatement()) { st =>
          // Serialize users of this fixed test schema; the session releases the lock when closed.
          st.execute("SELECT pg_advisory_lock(16188001)")
          st.execute("DROP SCHEMA IF EXISTS ahc_test CASCADE")
          try
            Flyway.configure().dataSource(db.url, db.user, db.password).schemas("ahc_test")
              .locations("classpath:db/migration").cleanDisabled(true).validateOnMigrate(true).load().migrate()
            st.execute("SET search_path TO ahc_test, public")
            val tables = Using.resource(st.executeQuery(
              "SELECT table_name FROM information_schema.tables WHERE table_schema='ahc_test'"
            )) { rows =>
              Iterator.continually(rows.next()).takeWhile(identity).map(_ => rows.getString(1)).toSet
            }
            assertEquals(tables, expectedTables + "flyway_schema_history")
            checkRows(st)
          finally st.execute("DROP SCHEMA IF EXISTS ahc_test CASCADE")
        }
      }
      ()
    }}
  }

  private def checkRows(st: Statement): Unit =
    val a = "'00000000-0000-0000-0000-000000000001'"
    val b = "'00000000-0000-0000-0000-000000000002'"
    val chat = "'00000000-0000-0000-0000-000000000003'"
    st.executeUpdate(s"INSERT INTO accounts VALUES ($a,'a@example.invalid','alpha','test',now()), ($b,'b@example.invalid','bravo','test',now())")
    st.executeUpdate(s"INSERT INTO conversations VALUES ($chat,'direct',now())")

    def circle(phase: String, deadline: String, openness: String): String =
      s"""WITH c AS (INSERT INTO conversations VALUES (gen_random_uuid(),'circle',now()) RETURNING id)
         |INSERT INTO circles SELECT gen_random_uuid(),id,$a,0,0,'test','$phase',$deadline,$openness,now() FROM c""".stripMargin
    def message(kind: String, author: String): String =
      s"INSERT INTO messages VALUES ($chat,1,$author,'$kind','hello','{}',now(),'test',NULL)"
    def friends(first: String, second: String, expires: String): String =
      s"INSERT INTO friendships VALUES ($first,$second,$chat,'temporary',$expires,now())"
    def rejected(statement: String, state: String): Unit =
      assertEquals(intercept[SQLException](st.executeUpdate(statement)).getSQLState, state)

    rejected(circle("proposed", "NULL", "NULL"), "23514")
    rejected(circle("settled", "NULL", "NULL"), "23514")
    rejected(circle("forming", "now()", "'open'"), "23514")
    rejected(message("system", a), "23514")
    rejected(message("human", "NULL"), "23514")
    rejected(friends(a, b, "NULL"), "23514")
    rejected(friends(b, a, "now()"), "23514")
    val invite = s"INSERT INTO invitations VALUES ($a,$b,'circle',$chat,now(),NULL)"
    assertEquals(st.executeUpdate(invite), 1)
    rejected(invite, "23505")
    assertEquals(st.executeUpdate(circle("proposed", "now()", "NULL")), 1)
    assertEquals(st.executeUpdate(circle("settled", "NULL", "'open'")), 1)
    assertEquals(st.executeUpdate(message("human", a)), 1)
