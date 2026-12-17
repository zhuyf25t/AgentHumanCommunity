package services.community

import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json
import java.util.UUID
import scala.concurrent.duration.*
import services.community.api.*
import services.community.objects.*
import services.community.tables.{GlobalMuteTable, MapInvisibleTable, ReportTable}
import services.identity.AccountFixtures
import services.identity.objects.{Account, AccountId, Actor, ActorKind, Email, Handle}
import services.identity.tables.AccountTable
import services.system.TestDatabase
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}

final class CommunityDatabaseSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 2.minutes
  private val database = ResourceSuiteLocalFixture("community-postgres", TestDatabase.isolated)
  override def munitFixtures = List(database)

  private def success[E, A](result: Either[E, A]): A =
    result.fold(error => fail(error.toString), identity)

  private def now: IO[Timestamp] = IO.realTimeInstant.map(Timestamp.fromInstant)

  private def table[A](f: Connection => IO[A]): IO[A] =
    database().run(new APIMessage[Either[CommandError, A]]:
      def plan(connection: Connection): IO[Either[CommandError, A]] =
        f(connection).map(value => Right(value))
    ).map(success(_))

  private def account(name: String, ready: Boolean = false): IO[Actor] =
    for
      id <- IO(UUID.randomUUID()).map(uuid => success(Json.fromString(uuid.toString).as[AccountId]))
      user = Account(id, success(Email.parse(s"$name@example.invalid")), success(Handle.parse(name)))
      _ <- table { c =>
        for
          stored <- AccountTable.insert(c, user, "test-only")
          _ = assert(stored)
          at <- now
          _ <- IO.whenA(ready)(AccountFixtures.setCreatedAt(c, id, at.plusSeconds(-601L)))
        yield ()
      }
    yield Actor(user, ActorKind.Human)

  private val text = success(GlobalText.parse("  早安\n校园 🏫  "))

  test("发言时复核真人、账号年龄和最新禁言，空轮询也更新资格") {
    CommunityRuntime.resource.use { runtime =>
      given CommunityRuntime = runtime
      given Transactions = database()
      val tx = database()
      for
        person <- account("speaker")
        id = person.account.id
        name = person.account.handle
        idle <- tx.run(GetGlobalChatMessage(id, None, None)).map(success(_))
        created <- table(c => AccountTable.createdAt(c, id)).map(_.getOrElse(fail("Missing account")))
        _ = assertEquals(idle.gate, GlobalSpeechGate.NewAccount(created.plusSeconds(600L)))
        _ <- assertIO(tx.live(SayGlobalMessage(person, text)),
          Left(CommandError.Forbidden(ForbiddenReason.NewAccount)))
        _ <- assertIO(tx.live(SayGlobalMessage(person.copy(via = ActorKind.Agent), text)),
          Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
        at <- now
        _ <- table(c => AccountFixtures.setCreatedAt(c, id, at.plusSeconds(-601L)))
        _ <- assertIO(tx.run(GetGlobalSpeechGateMessage(id)), Right(GlobalSpeechGate.Allowed))
        first <- tx.run(MuteGlobalMessage(name, 5, "first")).map(success(_))
        until <- tx.run(MuteGlobalMessage(name, 1, "🏫" * 201)).map(success(_))
        _ = assert(until.isBefore(first))
        _ <- assertIO(table(c => GlobalMuteTable.activeUntil(c, id, until.plusMillis(-1L))), Some(until))
        _ <- assertIO(table(c => GlobalMuteTable.activeUntil(c, id, until)), None)
        _ <- assertIO(tx.live(SayGlobalMessage(person, text)),
          Left(CommandError.Forbidden(ForbiddenReason.Muted)))
        read <- tx.run(GetGlobalChatMessage(id, Some(0L), Some(idle.epoch))).map(success(_))
        _ = assertEquals(read, idle.copy(gate = GlobalSpeechGate.Muted(until)))
        _ <- assertIO(tx.run(UnmuteGlobalMessage(name)), Right(true))
        _ <- assertIO(tx.run(UnmuteGlobalMessage(name)), Right(false))
        results <- List.fill(2)(tx.live(SayGlobalMessage(person, text))).parSequence
        _ = assertEquals(results.collect { case Right(line) => line.seq }, List(1L))
        _ = assertEquals(results.count(_.left.exists {
          case CommandError.RateLimited(wait) => wait > 0L && wait <= 3000L
          case _ => false
        }), 1)
        seen <- tx.run(GetGlobalChatMessage(id, Some(1L), Some(idle.epoch))).map(success(_))
        _ = assertEquals(seen, idle.copy(gate = GlobalSpeechGate.Allowed))
        whole <- tx.run(GetGlobalChatMessage(id, Some(999L), None)).map(success(_))
        _ = assertEquals(whole.lines.map(_.seq), List(1L))
        invalid <- tx.run(GetGlobalChatMessage(id, Some(-1L), None))
        _ = assert(invalid.left.exists { case CommandError.Invalid("after", _) => true; case _ => false })
        _ <- List(0, 8761).traverse_ { hours =>
          tx.run(MuteGlobalMessage(name, hours, "")).map { result =>
            assert(result.left.exists { case CommandError.Invalid("hours", _) => true; case _ => false })
          }
        }
      yield ()
    }
  }

  test("重启后同序号不误认旧消息，限额包含已处理记录，并发争最后一次只成功一份") {
    given Transactions = database()
    val tx = database()
    for
      writer <- account("evidence", ready = true)
      second <- account("replacement", ready = true)
      person <- account("reporter")
      reporter = person.account.id
      player = ReportTarget.Player(writer.account.id)
      first <- CommunityRuntime.resource.use { runtime =>
        given CommunityRuntime = runtime
        for
          line <- tx.live(SayGlobalMessage(writer, text)).map(success(_))
          target = ReportTarget.Line(line.epoch, line.seq)
          _ <- List(ReportTarget.Player(writer.account.id), target).traverse_ { self =>
            tx.run(ReportMessage(writer.account.id, self, "self")).map { result =>
              assert(result.left.exists { case CommandError.Invalid("target", _) => true; case _ => false })
            }
          }
          bad <- tx.run(ReportMessage(reporter, target, " \n "))
          _ = assert(bad.left.exists { case CommandError.Invalid("reason", _) => true; case _ => false })
          _ <- assertIO(tx.run(ReportMessage(reporter, target, "  证据\n说明  ")), Right(()))
          _ <- runtime.window.update(w => w.copy(lines = Vector(line.copy(at = line.at.plusSeconds(-1801L)))))
          _ <- assertIO(tx.run(ReportMessage(reporter, target, "expired")), Left(CommandError.NotFound("line")))
        yield line
      }
      _ <- CommunityRuntime.resource.use { runtime =>
        given CommunityRuntime = runtime
        for
          replacement <- tx.live(SayGlobalMessage(second, text)).map(success(_))
          _ = assertEquals(first.seq, replacement.seq)
          _ = assertNotEquals(first.epoch, replacement.epoch)
          page <- tx.run(GetGlobalChatMessage(reporter, Some(800L), Some(first.epoch))).map(success(_))
          _ = assertEquals(page.lines, List(replacement))
          stale = ReportTarget.Line(first.epoch, first.seq)
          _ <- assertIO(tx.run(ReportMessage(reporter, stale, "stale")), Left(CommandError.NotFound("line")))
          records <- tx.run(ListReportsMessage(false)).map(success(_))
          row = records.find(_.reporter.contains(reporter)).getOrElse(fail("Missing evidence"))
          _ = assertEquals(row.target, writer.account.id)
          _ = assertEquals(row.handle, writer.account.handle)
          _ = assertEquals(row.excerpt, Some(first.text))
          _ = assertEquals(row.reason, "证据\n说明")
          _ <- assertIO(tx.run(MarkReportHandledMessage(ReportId.compact(row.id))), Right(()))
          _ <- List.fill(18)(tx.run(ReportMessage(reporter, player, "player")).map(success(_))).sequence_
          submissions <- List(player, ReportTarget.Player(second.account.id))
            .parTraverse(t => tx.run(ReportMessage(reporter, t, "quota")))
          _ = assertEquals(submissions.count(_.isRight), 1)
          _ = assertEquals(submissions.collect { case Left(e) => e },
            List(CommandError.Conflict(ConflictReason.ReportDailyLimit)))
          reports <- tx.run(ListReportsMessage(true)).map(success(_).filter(_.reporter.contains(reporter)))
          _ = assertEquals(reports.size, 20)
          _ = assertEquals(reports.count(_.excerpt.isDefined), 1)
          _ = assertEquals(reports.count(_.handledAt.isDefined), 1)
        yield ()
      }
    yield ()
  }

  test("同前八位必须用完整编号，重复处理不覆盖第一次处理时间") {
    val tx = database()
    val short = "1234abcd"
    val compact = short + "0" * 23 + "1"
    val first = success(ReportId.parse(compact))
    val second = success(ReportId.parse(short + "0" * 23 + "2"))
    val canonical = "1234abcd-0000-0000-0000-000000000001"
    assertEquals(success(ReportId.parse(canonical)), first)
    assertEquals(ReportId.compact(first), compact)
    for
      person <- account("queue_owner")
      target <- account("queue_target")
      at <- now
      base = Report(first, Some(person.account.id), target.account.id,
        target.account.handle, None, "pending", at, None)
      _ <- table(c => ReportTable.insert(c, base) *> ReportTable.insert(c, base.copy(id = second)))
      _ <- List("1234ABCD", "1234abc%", canonical, "", "1234abc").traverse_ { invalid =>
        tx.run(MarkReportHandledMessage(invalid)).map { result =>
          assert(result.left.exists { case CommandError.Invalid("prefix", _) => true; case _ => false })
        }
      }
      _ <- assertIO(tx.run(MarkReportHandledMessage(short)),
        Left(CommandError.Conflict(ConflictReason.AmbiguousReport)))
      pending <- tx.run(ListReportsMessage(false)).map(success(_))
      _ = assertEquals(pending.filter(_.reporter == base.reporter).map(_.id), List(first, second))
      _ <- assertIO(tx.run(MarkReportHandledMessage(compact)), Right(()))
      after <- tx.run(ListReportsMessage(true)).map(success(_))
      handled = after.find(_.id == first).flatMap(_.handledAt)
      _ = assert(handled.isDefined)
      _ <- assertIO(tx.run(MarkReportHandledMessage(compact)), Left(CommandError.NotFound("report")))
      _ <- assertIO(tx.run(MarkReportHandledMessage(short)), Right(()))
      done <- tx.run(ListReportsMessage(true)).map(success(_))
      _ = assertEquals(done.find(_.id == first).flatMap(_.handledAt), handled)
      _ = assert(done.find(_.id == second).exists(_.handledAt.isDefined))
      _ <- assertIO(tx.run(MarkReportHandledMessage(short)), Left(CommandError.NotFound("report")))
    yield ()
  }

  test("留存边界既不显示也不提前清扫，24 小时计数同样使用开区间") {
    val tx = database()
    for
      reporter <- account("retention")
      accused <- account("retention_target")
      at <- now
      boundary = at.plusSeconds(-31L * 86400L)
      reports <- List(-1L, 0L, 1L).traverse { delta =>
        IO(UUID.randomUUID()).map { uuid =>
          Report(ReportId.fromGenerated(uuid), Some(reporter.account.id), accused.account.id,
            accused.account.handle, None, "expiry", boundary.plusMillis(delta), None)
        }
      }
      _ <- table(c => reports.traverse_(r => ReportTable.insert(c, r)))
      count <- table(c => ReportTable.countSince(c, reporter.account.id, boundary))
      _ = assertEquals(count, 1)
      list <- table(c => ReportTable.recent(c, boundary, true))
      _ = assertEquals(list.filter(_.reporter.contains(reporter.account.id)), reports.takeRight(1))
      _ <- assertIO(table(c => ReportTable.prune(c, boundary)), 1)
      _ <- assertIO(tx.run(PruneReportsMessage()), Right(2))
      _ <- assertIO(tx.run(PruneReportsMessage()), Right(0))
    yield ()
  }

  test("重复改变地图隐身是幂等操作，写事务被拒绝后回滚") {
    val tx = database()
    for
      person <- account("invisible")
      id = person.account.id
      _ <- List.fill(2)(assertIO(tx.run(SetVisibilityMessage(id, true)), Right(Visibility(true)))).sequence_
      _ <- assertIO(table(c => MapInvisibleTable.all(c)), Set(id))
      rejected <- tx.run(new APIMessage[Either[CommandError, Unit]]:
        def plan(c: Connection): IO[Either[CommandError, Unit]] =
          MapInvisibleTable.show(c, id).as(Left(CommandError.Unauthenticated))
      )
      _ = assertEquals(rejected, Left(CommandError.Unauthenticated))
      _ <- assertIO(table(c => MapInvisibleTable.all(c)), Set(id))
      _ <- List.fill(2)(assertIO(tx.run(SetVisibilityMessage(id, false)), Right(Visibility(false)))).sequence_
      _ <- assertIO(table(c => MapInvisibleTable.all(c)), Set.empty[AccountId])
    yield ()
  }
