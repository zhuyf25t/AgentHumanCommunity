package services.system

import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.Semaphore
import cats.syntax.all.*
import java.sql.SQLException
import java.util.UUID
import javax.sql.DataSource
import scala.compiletime.testing.typeCheckErrors
import scala.concurrent.duration.*
import scala.util.Using
import services.identity.api.RegisterMessage
import services.identity.objects.{AccountId, Email, Handle, Password, RegisterRequest}
import services.identity.tables.AccountTable
import services.profile.objects.SkinId
import services.profile.tables.SkinGrantTable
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

  private def register(config: DbConfig, name: String): RegisterMessage =
    val email = parsed(Email.parse(s"$name@example.test"))
    val handle = parsed(Handle.parse(name))
    val password = parsed(Password.parse("isolated-test-password"))
    given AppConfig = parsed(AppConfig.parse(Map("AHC_DB_PASSWORD" -> "test"))).copy(db = config)
    RegisterMessage(RegisterRequest(email, password, handle))

  private def lookup(tx: Transactions, name: String): IO[Option[AccountId]] =
    val handle = parsed(Handle.parse(name))
    tx.run(Action[Option[AccountId]](c => AccountTable.idByHandle(c, handle).map(Right(_))))
      .map(accepted)

  private val refusal = CommandError.Forbidden(ForbiddenReason.Pilot)
  private val expected = Set(
    "accounts", "invite_codes", "conversations", "human_sessions", "agent_links",
    "pairing_codes", "account_bans", "player_cards", "skin_grants", "avatars",
    "friendships", "blocks", "invitations", "missed_requests", "social_invite_receipts",
    "circles", "messages", "conversation_reads", "conversation_clears", "agent_settings",
    "card_proposals", "reports", "global_mutes", "map_invisible", "circle_members",
    "circle_arrivals", "groups", "group_members"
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

  test("空库迁移、重启、目录互斥及不同实例之间的隔离") {
    val (outsideConfig, outside) = db()
    val name = "migration_user"
    val skin = parsed(SkinId.parse("test-outfit"))
    TestDatabase.directory.use { root =>
      def cluster = LanDatabase.resource(root, reset = false)
      def session = for
        config <- cluster
        pool <- Database.resource(config)
        tx <- Transactions.resource(pool)
      yield (config, pool, tx)
      for
        first <- outside.run(register(outsideConfig, name)).map(accepted(_).actor.account.id)
        persisted <- session.use { (config, pool, tx) =>
          for
            _ <- tables(pool)
            _ <- Database.health(pool).map(ok => assert(ok))
            locked <- cluster.use(_ => IO.unit).attempt
            _ = assert(locked.left.exists(_.isInstanceOf[IllegalStateException]))
            id <- tx.run(register(config, name)).map(accepted(_).actor.account.id)
            _ = assertNotEquals(id, first)
            other <- tx.run(register(config, "second_user")).map(accepted(_).actor.account.id)
            result <- tx.run(Action[List[Boolean]](c =>
              List(id, id, other).traverse(SkinGrantTable.grant(c, _, skin)).map(Right(_))))
            _ = assertEquals(accepted(result), List(true, false, true))
            missing <- tx.run(Action[Boolean](c => SkinGrantTable.grant(c, first, skin).map(Right(_)))).attempt
            _ = assert(missing.left.exists {
              case sql: SQLException => sql.getSQLState == "23503"
              case _ => false
            })
            _ <- tx.run(Action[Unit](c => SkinGrantTable.revoke(c, id, skin).as(Left(refusal))))
          yield id
        }
        _ <- session.use { (_, pool, tx) =>
          for
            _ <- tables(pool)
            id <- lookup(tx, name)
            _ = assertEquals(id, Some(persisted))
            grants <- tx.run(Action[Set[SkinId]](c => SkinGrantTable.granted(c, persisted).map(Right(_))))
          yield assertEquals(accepted(grants), Set(skin))
        }
        retained <- lookup(outside, name)
      yield assertEquals(retained, Some(first))
    }
  }

  test("业务拒绝、抛错、提交前取消和授权复核拒绝均回滚，未提交数据不可见") {
    val (config, tx) = db()
    List("denied", "exception", "cancel", "recheck").traverse_ { mode =>
      val name = "rollback_" + mode
      for
        written <- Deferred[IO, Unit]
        continue <- Deferred[IO, Unit]
        notifications <- Ref.of[IO, Int](0)
        action = Action[Unit] { c =>
          for
            issued <- register(config, name).plan(c).map(accepted)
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
    val (config, tx) = db()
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
          issued <- register(config, name).plan(c).map(accepted)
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
    val (config, tx) = db()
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
            tx.run(register(config, "independent")).map(accepted).as(Left(refusal))
        }).map(result => assertEquals(result, Left(refusal)))
      }.timeout(30.seconds)
      id <- lookup(tx, "independent")
      count <- calls.get
    yield
      assert(id.nonEmpty)
      assertEquals(count, 0)
  }

  test("只对明确请求且成功回滚的凭证冲突重试，最多三次") {
    val (config, tx) = db()
    for
      attempts <- Ref.of[IO, Int](0)
      callbacks <- Ref.of[IO, Int](0)
      result <- tx.run(Action[Unit] { c =>
        for
          count <- attempts.updateAndGet(_ + 1)
          _ <- register(config, "retry_collision").plan(c).map(accepted)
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
