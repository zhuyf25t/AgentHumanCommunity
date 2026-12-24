package services.system

import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.Semaphore
import cats.syntax.all.*
import java.sql.{DriverManager, SQLException}
import org.flywaydb.core.Flyway
import java.util.UUID
import javax.sql.DataSource
import scala.compiletime.testing.typeCheckErrors
import scala.concurrent.duration.*
import scala.util.Using
import services.identity.api.RegisterMessage
import services.identity.objects.{AccountId, Email, Handle, Password, RegisterRequest}
import services.identity.tables.AccountTable
import services.profile.objects.SkinId
import services.profile.tables.PlayerCardTable
import services.profile.objects.PlayerCard
import services.system.api.*
import services.system.objects.*
import services.system.utils.{Database, LanDatabase}

final class TransactionSpec extends munit.CatsEffectSuite:
  override def munitIOTimeout: Duration = 120.seconds
  private val db = ResourceSuiteLocalFixture("isolated PostgreSQL", TestDatabase.initialized)
  override def munitFixtures = List(db)

  private final case class Action[A](body: Connection => IO[Either[CommandError, A]])
      extends APIMessage[Either[CommandError, A]]:
    def plan(connection: Connection): IO[Either[CommandError, A]] = body(connection)

  private final case class Live[A](body: Connection => IO[Either[CommandError, A]])
      extends APIMessage[Either[CommandError, A]] with LiveCapable:
    def plan(connection: Connection): IO[Either[CommandError, A]] = body(connection)

  private def parsed[A](value: Either[String, A]): A = value.fold(msg => fail(msg), identity)
  private def accepted[A](value: Either[CommandError, A]): A =
    value.fold(reason => fail(s"Unexpected refusal: $reason"), identity)

  private def register(name: String): RegisterMessage =
    val email = parsed(Email.parse(s"$name@example.test"))
    val handle = parsed(Handle.parse(name))
    val password = parsed(Password.parse("isolated-test-password"))
    RegisterMessage(RegisterRequest(email, password, handle))

  private def lookup(tx: Transactions, name: String): IO[Option[AccountId]] =
    val handle = parsed(Handle.parse(name))
    tx.run(Action[Option[AccountId]](c => AccountTable.idByHandle(c, handle).map(Right(_))))
      .map(accepted)

  private val refusal = CommandError.Forbidden(ForbiddenReason.Pilot)
  private val expected = Set(
    "accounts", "conversations", "human_sessions", "agent_links",
    "pairing_codes", "account_bans", "player_cards", "avatars",
    "friendships", "blocks", "invitations", "missed_requests", "social_invite_receipts",
    "circles", "messages", "conversation_reads", "conversation_clears", "agent_settings",
    "card_proposals", "reports", "global_mutes", "circle_members",
    "groups", "group_members"
  )

  private def tables(pool: DataSource): IO[Unit] = IO.blocking {
    Using.resource(pool.getConnection) { connection =>
      val names = Using.resource(connection.getMetaData.getTables(
        connection.getCatalog, "public", "%", Array("TABLE"))) { rows =>
        val found = Set.newBuilder[String]
        while rows.next() do found += rows.getString("TABLE_NAME")
        found.result()
      }
      assertEquals(names - "flyway_schema_history", expected)
      assert(names.contains("flyway_schema_history"))
    }
  }

  test("只归档 V1 退出使用的字段和数据，保留现有名片与外观") {
    TestDatabase.fresh.use { config =>
      val account = UUID.randomUUID()
      val seed = IO.blocking {
        Flyway.configure(getClass.getClassLoader).locations("classpath:db/migration")
          .dataSource(config.url, config.user, config.password).target("1").load().migrate()
        Using.resource(DriverManager.getConnection(config.url, config.user, config.password)) { con =>
          Using.resource(con.createStatement()) { statement =>
            statement.execute(s"""
              INSERT INTO accounts(id, email, handle, password_hash)
                VALUES ('$account','sample@example.test','example','test-only');
              INSERT INTO player_cards(account_id, display_name, skin_id, bio, tags, college, campus_identity, about, updated_at)
                VALUES ('$account','测试','student','简介',ARRAY['阅读'],'学院','Alumni','详细介绍',now());
              INSERT INTO skin_grants VALUES ('$account','student');
              INSERT INTO invite_codes(code, uses) VALUES ('ABC123',1);
              INSERT INTO map_invisible VALUES ('$account');
            """)
          }
        }
      }
      seed *> Database.resource(config).use { pool => IO.blocking {
        Using.resource(pool.getConnection) { con =>
          Using.resource(con.createStatement()) { statement =>
            Using.resource(statement.executeQuery("""
              SELECT display_name, skin_id, bio, tags[1], about, (SELECT count(DISTINCT source) FROM retired_v1),
                (SELECT original ->> 'college' FROM retired_v1 WHERE source = 'player_cards'),
                NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
                  AND table_name='player_cards' AND column_name IN ('college','campus_identity')),
                to_regclass('skin_grants') IS NULL AND to_regclass('map_invisible') IS NULL
                  AND to_regclass('invite_codes') IS NULL
              FROM player_cards
            """)) { rows =>
              assert(rows.next())
              assertEquals((1 to 5).map(i => rows.getString(i)).toList,
                List("测试", "student", "简介", "阅读", "详细介绍"))
              assertEquals(rows.getInt(6), 4)
              assertEquals(rows.getString(7), "学院")
              assert(rows.getBoolean(8) && rows.getBoolean(9))
              assert(!rows.next())
            }
          }
        }
      }}
    }
  }

  test("V3 保留搭话回执、群邀请和原成员，旧圈按人数转换，停用的数据仅归档") {
    TestDatabase.fresh.use { config =>
      val a = UUID.randomUUID()
      val b = UUID.randomUUID()
      val c = UUID.randomUUID()
      val chat = UUID.randomUUID()
      val circle = UUID.randomUUID()
      val paused = UUID.randomUUID()
      val closedChat = UUID.randomUUID()
      val key = UUID.randomUUID()
      val seed = IO.blocking {
        Flyway.configure(getClass.getClassLoader).locations("classpath:db/migration")
          .dataSource(config.url, config.user, config.password).target("2").load().migrate()
        Using.resource(DriverManager.getConnection(config.url, config.user, config.password)) { con =>
          Using.resource(con.createStatement()) { stmt =>
            stmt.execute(s"""
              INSERT INTO accounts(id, email, handle, password_hash) VALUES
                ('$a','one@example.test','reader1','test-only'),
                ('$b','two@example.test','reader2','test-only'),
                ('$c','three@example.test','reader3','test-only');
              INSERT INTO conversations VALUES ('$chat','circle',now());
              INSERT INTO circles(id, conversation_id, creator_id, created_by_agent, scene_id,
                center_x, center_y, name, phase, deadline, created_at, idempotency_key)
              VALUES ('$circle','$chat','$a',false,'hall',1,2,'晚读','forming',now(),now(),'$key');
              INSERT INTO circle_members VALUES ('$circle','$a',now()),('$circle','$b',now()),('$circle','$c',now());
              INSERT INTO conversations VALUES ('$closedChat','circle',now());
              INSERT INTO circles(id, conversation_id, creator_id, created_by_agent, scene_id,
                center_x, center_y, name, phase, paused_at, openness, created_at, idempotency_key)
              VALUES ('$paused','$closedChat','$b',false,'lab',1,2,'旧圈','settled',now(),'closed',now(),'$key');
              INSERT INTO circle_members VALUES ('$paused','$b',now());
              INSERT INTO agent_settings VALUES ('$a',
                '{"autoAccept":"FriendsOnly","budget":12,"injection":"Ask","greets":2}',now());
              INSERT INTO invitations(from_id,to_id,subject,subject_id)
                VALUES ('$a','$b','circle','$circle'),('$b','$c','group','$chat');
              INSERT INTO social_invite_receipts(sender_id,scope,key,action,result,until_at) VALUES
                ('$a','acquaint','$key','$b','{"from":"$a","to":"$b","subject":{"kind":"Acquaint"},"expiresAt":"2026-12-24T10:00:00Z"}',now()),
                ('$a','circle/invite','$key','legacy','{}',now());
            """)
          }
        }
      }
      seed *> Database.resource(config).use { pool => IO.blocking {
        Using.resource(pool.getConnection) { con =>
          Using.resource(con.createStatement()) { stmt =>
            Using.resource(stmt.executeQuery(s"""
              SELECT (SELECT count(*) FROM circle_members) = 4,
                (SELECT phase = 'settled' AND deadline IS NULL FROM circles WHERE id = '$circle'),
                (SELECT phase = 'dissolved' AND deadline IS NULL FROM circles WHERE id = '$paused'),
                (SELECT settings = '{"autoAccept":"Never","greets":2}'::jsonb FROM agent_settings WHERE account_id = '$a'),
                (SELECT subject = 'group' FROM invitations),
                (SELECT target_id = '$b' AND expires_at = '2026-12-24T10:00:00Z'::timestamptz
                  FROM social_invite_receipts WHERE sender_id = '$a' AND key = '$key'),
                (SELECT count(*) FROM retired_v2) = 4, to_regclass('circle_arrivals') IS NULL
            """)) { rows =>
              assert(rows.next())
              (1 to 8).foreach(i => assert(rows.getBoolean(i), s"V3 column $i"))
            }
          }
        }
      }}
    }
  }

  test("空库迁移、重启、目录互斥及不同实例之间的隔离") {
    val (_, outside) = db()
    val name = "migration_user"
    val skin = parsed(SkinId.parse("test-outfit"))
    TestDatabase.directory.use { root =>
      def cluster = LanDatabase.resource(root, reset = false)
      def session = for
        config <- cluster
        pool <- Database.resource(config)
        tx <- Transactions.resource(pool)
      yield (pool, tx)
      for
        first <- outside.run(register(name)).map(accepted(_).actor.account.id)
        persisted <- session.use { (pool, tx) =>
          for
            _ <- tables(pool)
            _ <- Database.health(pool).map(ok => assert(ok))
            locked <- cluster.use(_ => IO.unit).attempt
            _ = assert(locked.left.exists(_.isInstanceOf[IllegalStateException]))
            id <- tx.run(register(name)).map(accepted(_).actor.account.id)
            _ = assertNotEquals(id, first)
            current <- tx.run(Action[Option[PlayerCard]](c => PlayerCardTable.cardOf(c, id).map(Right(_))))
            face = accepted(current).getOrElse(fail("missing card")).face
            _ <- tx.run(Action[Unit](c =>
              PlayerCardTable.upsert(c, id, face.copy(skinId = skin)).as(Right(())))).map(accepted)
            missing <- tx.run(Action[Unit](c => PlayerCardTable.upsert(c, first, face).as(Right(())))).attempt
            _ = assert(missing.left.exists {
              case sql: SQLException => sql.getSQLState == "23503"
              case _ => false
            })
            _ <- tx.run(Action[Unit](c => PlayerCardTable.upsert(c, id, face).as(Left(refusal))))
          yield id
        }
        _ <- session.use { (pool, tx) =>
          for
            _ <- tables(pool)
            id <- lookup(tx, name)
            _ = assertEquals(id, Some(persisted))
            card <- tx.run(Action[Option[PlayerCard]](c => PlayerCardTable.cardOf(c, persisted).map(Right(_))))
          yield assertEquals(accepted(card).map(_.face.skinId), Some(skin))
        }
        retained <- lookup(outside, name)
      yield assertEquals(retained, Some(first))
    }
  }

  test("业务拒绝、抛错、提交前取消和授权复核拒绝均回滚，未提交数据不可见") {
    val (_, tx) = db()
    List("denied", "exception", "cancel", "recheck").traverse_ { mode =>
      val name = "rollback_" + mode
      for
        written <- Deferred[IO, Unit]
        continue <- Deferred[IO, Unit]
        notifications <- Ref.of[IO, Int](0)
        action = Action[Unit] { c =>
          for
            issued <- register(name).plan(c).map(accepted)
            current <- AccountTable.idByHandle(c, issued.actor.account.handle)
            _ = assertEquals(current, Some(issued.actor.account.id))
            _ <- c.afterCommit(notifications.update(_ + 1))
            _ <- c.beforeCommit(IO.pure(if mode == "recheck" then Left(refusal) else Right(())))
            _ <- written.complete(())
            _ <- continue.get
            _ <- IO.raiseWhen(mode == "exception")(new IllegalStateException("Injected plan failure"))
          yield if mode == "denied" then Left(refusal) else Right(())
        }
        _ <- tx.run(action).attempt.background.use { completion =>
          for
            _ <- written.get.timeout(30.seconds)
            hidden <- lookup(tx, name)
            _ = assertEquals(hidden, None)
            _ <- if mode == "cancel" then IO.unit
              else continue.complete(()) *> completion.flatMap(_.embedNever).map { result =>
                if mode == "exception" then assert(result.left.exists(_.isInstanceOf[IllegalStateException]))
                else assertEquals(result, Right(Left(refusal)))
              }
          yield ()
        }
        absent <- lookup(tx, name)
        count <- notifications.get
      yield
        assertEquals(absent, None)
        assertEquals(count, 0)
    }
  }

  test("提交后可从新事务读取，回调异常不撤销业务，资源按逆序释放") {
    val (_, tx) = db()
    val name = "committed"
    for
      trail <- Ref.of[IO, Vector[String]](Vector.empty)
      stale <- Deferred[IO, Connection]
      key = LocalKey.fresh[String]()
      second = LocalKey.fresh[String]()
      track = (tag: String) => Resource.make(trail.update(_ :+ s"+$tag").as(tag))(
        _ => trail.update(_ :+ s"-$tag"))
      result <- tx.run(Action[AccountId] { c =>
        for
          _ <- stale.complete(c)
          a <- c.once(key, track("first"))
          b <- c.once(key, track("unreachable"))
          _ = assertEquals(a, b)
          _ <- c.once(second, track("second"))
          issued <- register(name).plan(c).map(accepted)
          _ <- c.beforeCommit(trail.update(_ :+ "check").as(Right(())))
          _ <- c.afterCommit(lookup(tx, name).flatMap { id =>
            trail.update(_ :+ (if id.contains(issued.actor.account.id) then "visible" else "absent")) *>
              IO.raiseError(new RuntimeException("Injected callback failure"))
          })
          _ <- c.afterCommit(trail.update(_ :+ "delivered"))
        yield Right(issued.actor.account.id)
      })
      current <- lookup(tx, name)
      history <- trail.get
      closed <- stale.get
      late <- AccountTable.handle(closed, accepted(result)).attempt
      registration <- closed.afterCommit(IO.unit).attempt
    yield
      assertEquals(current, Some(accepted(result)))
      assertEquals(history, Vector("+first", "+second", "check", "visible", "delivered", "-second", "-first"))
      assert(late.isLeft && registration.isLeft)
  }

  test("同键等待取消后可继续移交，不同键互不阻塞") {
    for
      locks <- KeyedLocks.create[Int]
      entered <- Deferred[IO, Unit]
      release <- Deferred[IO, Unit]
      active <- Ref.of[IO, Int](0)
      first <- locks.hold(1).use(_ => entered.complete(()) *> release.get).start
      _ <- entered.get
      _ <- locks.hold(2).use_.timeout(5.seconds)
      contender = locks.hold(1).use { _ =>
        active.getAndUpdate(_ + 1).flatMap(count => IO(assertEquals(count, 0))) *>
          IO.cede *> active.update(_ - 1)
      }
      waiting <- List.fill(3)(contender.start).sequence
      _ <- IO.cede.replicateA_(5)
      _ <- waiting(1).cancel.timeout(5.seconds)
      _ <- release.complete(())
      _ <- List(first, waiting.head, waiting.last).traverse_(_.joinWithNever.timeout(5.seconds))
      _ <- locks.hold(1).use_.timeout(5.seconds)
    yield ()
  }

  test("许可重入复用，在排队取消时不遗留未登记资源") {
    val (_, tx) = db()
    val key = LocalKey.fresh[Unit]()
    for
      gate <- Semaphore[IO](1L)
      waiting <- Deferred[IO, Unit]
      _ <- tx.live(Live[Unit] { c =>
        c.once(key, gate.permit) *> c.once(key, gate.permit).as(Right(()))
      }).map(accepted).timeout(5.seconds)
      _ <- gate.permit.use { _ =>
        val message = Live[Unit](c => waiting.complete(()) *> c.once(key, gate.permit).as(Right(())))
        tx.live(message).background.use(_ => waiting.get *> IO.cede.replicateA_(3))
      }.timeout(5.seconds)
      _ <- gate.permit.use_.timeout(5.seconds)
      permits <- gate.available
    yield assertEquals(permits, 1L)
  }

  test("live 无法执行 SQL，独立短事务不随外层拒绝回滚，长等待不占用数据库连接") {
    val (_, tx) = db()
    for
      calls <- Ref.of[IO, Int](0)
      bad <- tx.live(Live[Unit] { c =>
        c.afterCommit(calls.update(_ + 1)) *>
          AccountTable.idByHandle(c, parsed(Handle.parse("sample"))).as(Right(()))
      }).attempt
      _ = assert(bad.left.exists(_.isInstanceOf[IllegalStateException]))
      reached <- List.fill(24)(Deferred[IO, Unit]).sequence
      _ <- reached.traverse { signal =>
        tx.live(Live[Unit](_ => signal.complete(()) *> IO.never)).background
      }.use { _ =>
        reached.traverse_(_.get) *> tx.live(Live[Unit] { c =>
          c.afterCommit(calls.update(_ + 1)) *>
            tx.run(register("independent")).map(accepted).as(Left(refusal))
        }).map(result => assertEquals(result, Left(refusal)))
      }.timeout(30.seconds)
      id <- lookup(tx, "independent")
      count <- calls.get
    yield
      assert(id.nonEmpty)
      assertEquals(count, 0)
  }

  test("只对明确请求且成功回滚的凭证冲突重试，最多三次") {
    val (_, tx) = db()
    for
      attempts <- Ref.of[IO, Int](0)
      callbacks <- Ref.of[IO, Int](0)
      result <- tx.run(Action[Unit] { c =>
        for
          count <- attempts.updateAndGet(_ + 1)
          _ <- register("retry_collision").plan(c).map(accepted)
          _ <- c.afterCommit(callbacks.update(_ + 1))
          _ <- IO.raiseWhen(count < 3)(RetryTransaction(new SQLException("Generated collision")))
        yield Right(())
      })
      count <- attempts.getAndSet(0)
      notified <- callbacks.get
      terminal <- tx.run(Action[Unit](_ =>
        attempts.update(_ + 1) *> IO.raiseError(RetryTransaction(new SQLException("Repeated collision"))))).attempt
      finalCount <- attempts.get
    yield
      assertEquals(accepted(result), ())
      assertEquals(count, 3)
      assertEquals(notified, 1)
      assert(terminal.left.exists(_.isInstanceOf[RetryTransaction]))
      assertEquals(finalCount, 3)
  }

  test("普通数据库消息不能在编译期传给 live") {
    val errors = typeCheckErrors("""
      def invalid(tx: services.system.api.Transactions, registration: services.identity.api.RegisterMessage) =
        tx.live(registration)
    """)
    assert(errors.nonEmpty)
  }

  test("配置拒绝无凭证生产部署、非法端口和不可信来源，日志不暴露凭证") {
    val production = Map("AHC_MODE" -> "production", "AHC_DB_PASSWORD" -> UUID.randomUUID().toString,
      "AHC_DB_USER" -> "test_account", "AHC_DB_URL" -> "jdbc:postgresql://localhost/test",
      "AHC_PUBLIC_ORIGIN" -> "https://play.example.test")
    val config = parsed(AppConfig.parse(production))
    assert(config.cookieSecure)
    assert(!config.toString.contains(config.db.password))
    assert(!config.toString.contains(config.db.user))
    assert(!config.toString.contains(config.db.url))
    assert(AppConfig.parse(production - "AHC_DB_PASSWORD").isLeft)
    assert(AppConfig.parse(production.updated("AHC_COOKIE_SECURE", "false")).isLeft)
    List("0", "-1", "65536", "n/a").foreach { value =>
      assert(AppConfig.parse(production.updated("AHC_HTTP_PORT", value)).isLeft)
    }
    List("http://host", "https://host/path", "https://user@host", "https://host#fragment").foreach { value =>
      assert(AppConfig.parse(production.updated("AHC_PUBLIC_ORIGIN", value)).isLeft)
    }
  }
