package services.system

import cats.effect.{Deferred, IO, Resource}
import cats.syntax.all.*
import com.comcast.ip4s.*
import io.circe.Json
import io.circe.syntax.*
import java.nio.file.{Files, Path, StandardOpenOption}
import java.util.UUID
import org.http4s.{Method, Request, Response, Status, Uri}
import org.typelevel.ci.CIString
import scala.concurrent.duration.*
import services.chat.objects.{ConversationId, ConversationKind}
import services.chat.tables.ConversationTable
import services.identity.api.RegisterMessage
import services.identity.objects.{Actor, Email, Handle, Password, RegisterRequest}
import services.profile.api.{ChangeSkinMessage, GetCardMessage, ListSkinsMessage}
import services.profile.objects.{ChangeSkinRequest, SkinId}
import services.realtime.api.RealtimeRuntime
import services.social.objects.{ChannelName, Circle, CircleId, CirclePhase}
import services.social.tables.{CircleMemberTable, CircleTable}
import services.system.api.*
import services.system.objects.*
import services.system.utils.{ArtControl, ArtFiles, AssetHttp}
import services.world.CampusFixtures
import services.world.api.{CloseZoneMessage, OpenZoneMessage, ReloadCampusMessage, WorldRuntime}
import services.world.objects.*

final class ArtReleaseSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 3.minutes
  private val database = ResourceSuiteLocalFixture("art database", TestDatabase.initialized)
  override def munitFixtures = List(database)
  private val first = ZoneId.parse("auditorium").fold(fail(_), identity)
  private val second = ZoneId.parse("jinchunyuan").fold(fail(_), identity)
  private val outdoor = SceneId.parse("auditorium-outdoor").fold(fail(_), identity)
  private val hall = SceneId.parse("auditorium-hall").fold(fail(_), identity)
  private val conflict = CommandError.Conflict(ConflictReason.MaintenanceRequired)

  private def config(root: Option[Path]): AppConfig =
    AppConfig(ipv4"127.0.0.1", port"0", "http://localhost:5173", database()._1,
      cookieSecure = false, assetRoot = root, rateUnauthPerMin = 30,
      mode = DeploymentMode.Development, trustProxy = false, serveWeb = false)

  private def unwrap[A](result: Either[CommandError, A]): A = result.fold(e => fail(e.toString), identity)

  private final case class Setup(
    root: Path, tx: Transactions, art: ArtRuntime, world: WorldRuntime,
    realtime: RealtimeRuntime, reload: ReloadArtMessage,
    close: ZoneId => IO[Either[CommandError, Unit]], open: ZoneId => IO[Either[CommandError, Unit]]
  ):
    def applyCandidate: IO[Either[CommandError, ReleaseId]] = tx.live(reload)
    def http(path: String, method: Method = Method.GET): IO[Response[IO]] =
      AssetHttp.assets(using config(Some(root)), art).orNotFound.run(
        Request[IO](method = method, uri = Uri.unsafeFromString(path)))

  private def start(root: Path, recover: Boolean = true): Resource[IO, Setup] =
    val tx = database()._2
    for
      art <- ArtRuntime.bootstrap(config(Some(root)), tx)
      world <- WorldRuntime.resource(GameRules.default, art)
      realtime <- RealtimeRuntime.resource(using world, tx, art)
      locks <- Resource.eval(KeyedLocks.create[ConversationId])
      reload = ReloadArtMessage(root)(using art, world, realtime, locks, tx)
      _ <- Resource.eval(reload.recover.map(unwrap).whenA(recover))
    yield Setup(root, tx, art, world, realtime, reload,
      id => tx.live(CloseZoneMessage(id)(using world, realtime, locks, tx)),
      id => tx.live(OpenZoneMessage(id)(using world, realtime, locks, tx)))

  private def edit(file: Path)(change: Json => Json): IO[Unit] =
    IO.blocking {
      val raw = ArtFiles.read[Json](file)
      Files.writeString(file, change(raw).noSpaces)
      ()
    }

  private def capacity(root: Path, value: Int): IO[Unit] =
    edit(root.resolve("staging/campus.json")) { data =>
      data.hcursor.downField("zones").downArray.downField("capacity")
        .set(value.asJson).top.getOrElse(fail("Missing zone capacity"))
    }

  private def cache(response: Response[IO]): Option[String] =
    response.headers.headers.find(_.name == CIString("Cache-Control")).map(_.value)

  test("初装核实真实包，同号完整复验，损坏候选不替换生效文件") {
    CampusFixtures.packaged.flatMap(root => start(root)).use { s =>
      for
        before <- s.art.read
        _ <- CampusFixtures.seal(s.root, "b")
        same <- s.applyCandidate.map(unwrap)
        _ = assertEquals(same, before.release)
        _ <- CampusFixtures.seal(s.root, "b")
        _ <- IO.blocking(Files.write(s.root.resolve("b/public/atlas/campus.png"), Array[Byte](0)))
        result <- s.applyCandidate
        _ = assert(result.isLeft)
        ready <- IO.blocking(ArtControl.hasCandidate(s.root))
        _ = assert(!ready)
        after <- s.art.read
        _ = assert(after eq before)
        _ <- CampusFixtures.seal(s.root, "b")
        _ <- IO.blocking(Files.writeString(s.root.resolve("b/unknown"), "unknown"))
        extra <- s.applyCandidate
        _ = assert(extra.isLeft)
        active <- IO.blocking(ArtControl.active(s.root))
      yield assertEquals(active, Some(ArtControl.state(before)))
    }
  }

  test("内置资源同样重算清单，仅提供公开投影") {
    val cfg = config(None)
    ArtRuntime.bootstrap(cfg, database()._2).use { art =>
      for
        current <- art.read
        index <- AssetHttp.assets(using cfg, art).orNotFound.run(
          Request[IO](uri = Uri.unsafeFromString("/assets/current.json")))
        body <- index.bodyText.compile.string
        _ = assertEquals(cache(index), Some("no-store"))
        _ = assertEquals(JsonConventions.decodeStrict[ArtIndex](body), Right(current.publicIndex))
      yield assert(!Files.exists(current.directory.resolve("active.json")))
    }
  }

  test("已重算摘要的损坏图层和越界轮廓仍然被拒，外部目录只有一个实例可写") {
    CampusFixtures.packaged.flatMap(root => start(root)).use { s =>
      val image = s.root.resolve("staging/public/atlas/campus.png")
      for
        initial <- s.art.read
        duplicate <- start(s.root).use(_ => IO.unit).attempt
        _ = assert(duplicate.isLeft)
        bytes <- IO.blocking(Files.readAllBytes(image))
        _ <- IO.blocking(Files.write(image, bytes.dropRight(3)))
        _ <- CampusFixtures.seal(s.root, "b")
        png <- s.applyCandidate
        _ = assert(png.isLeft)
        _ <- IO.blocking(Files.write(image, bytes))
        _ <- edit(s.root.resolve("staging/public/atlas/regions.json")) { atlas =>
          atlas.hcursor.downField("regions").downArray.downField("polygon").downArray
            .downField("x").set((-1).asJson).top.getOrElse(fail("Missing region"))
        }
        _ <- CampusFixtures.seal(s.root, "b")
        region <- s.applyCandidate
        _ = assert(region.isLeft)
        active <- s.art.read
      yield assert(active eq initial)
    }
  }

  test("公开资源按段校验，仅当前场景投影可读，HEAD 与 GET 规则一致") {
    CampusFixtures.withDoors.flatMap(root => start(root)).use { s =>
      for
        active <- s.art.read
        prefix = s"/assets/${active.release}"
        _ <- List("active.json", "manifest.json", "candidate.json", "campus.json", "ATTRIBUTION.md",
          "public/atlas/campus.png", "atlas/%2e%2e/campus.json", "atlas%2fcampus.png",
          "atlas%252fcampus.png", "atlas//campus.png", "atlas/%00campus.png",
          "scenes/unknown/map.tmj").traverse_ { bad =>
            s.http(s"$prefix/$bad").map { response =>
              assertEquals(response.status, Status.NotFound, bad)
              assertEquals(cache(response), Some("no-store"))
            }
          }
        head <- s.http(s"$prefix/scenes/$outdoor/map.tmj", Method.HEAD)
        _ = assertEquals(head.status, Status.Ok)
        _ = assert(head.contentLength.exists(_ > 0))
        length <- head.body.compile.count
        _ = assertEquals(length, 0L)
        good <- s.http(s"$prefix/scenes/$outdoor/map.tmj")
        data <- good.bodyText.compile.string
        _ = assert(!data.contains("referenceX") && !data.contains("referenceY"))
        _ = assert(cache(good).exists(_.contains("immutable")))
        doors <- s.http(s"$prefix/scenes/$outdoor/portals.json")
        public <- doors.bodyText.compile.string
        _ = assert(public.contains("auditorium-hall") && !public.contains("anchor"))
        _ <- List("/api/absent", "/ws", "/assets/active.json", "/skill/private.txt",
          "/static/../index.html", "/dev/world").traverse_ { route =>
          AssetHttp.bundled.orNotFound.run(Request[IO](uri = Uri.unsafeFromString(route)))
            .map(r => assertEquals(r.status, Status.NotFound))
        }
      yield assert(!Files.exists(s.root.resolve(".reading-a")))
    }
  }

  test("在线替换不混包，旧流可以读完，最后一个释放后才回收读取标记") {
    CampusFixtures.withDoors.flatMap(root => start(root)).use { s =>
      for
        before <- s.art.read
        path = s"/assets/${before.release}/atlas/campus.png"
        firstStream <- s.http(path)
        secondStream <- s.http(path)
        expected <- IO.blocking(Files.readAllBytes(before.directory.resolve("public/atlas/campus.png")))
        _ <- IO.blocking(Files.writeString(s.root.resolve("staging/ATTRIBUTION.md"),
          "\nUpdated credit\n", StandardOpenOption.APPEND))
        _ <- CampusFixtures.seal(s.root, "b")
        installed <- s.applyCandidate.map(unwrap)
        _ = assertNotEquals(installed, before.release)
        _ = assert(Files.exists(s.root.resolve(".reading-a")))
        expired <- s.http(path)
        _ = assertEquals(expired.status, Status.Gone)
        _ = assertEquals(cache(expired), Some("no-store"))
        old <- firstStream.body.compile.to(Array)
        _ = assert(old.sameElements(expected))
        _ = assert(Files.exists(s.root.resolve(".reading-a")))
        _ <- secondStream.body.take(1).compile.drain
        _ = assert(!Files.exists(s.root.resolve(".reading-a")))
        active <- s.art.read
        _ = assertEquals(active.status, before.status)
        _ = assertEquals(active.campus, before.campus)
      yield assert(!active.pending)
    }
  }

  test("开放或正在关闭的区域拒绝逻辑变更，关闭后只有明确重试可生效") {
    CampusFixtures.withDoors.flatMap(root => start(root)).use { s =>
      for
        before <- s.art.read
        _ <- capacity(s.root, 101)
        _ <- CampusFixtures.seal(s.root, "b")
        denied <- s.applyCandidate
        _ = assertEquals(denied, Left(conflict))
        at <- s.art.beginClosing(first).map(unwrap)
        again <- s.art.beginClosing(first).map(unwrap)
        _ = assertEquals(again, at)
        closing <- s.applyCandidate
        _ = assertEquals(closing, Left(conflict))
        _ <- s.close(first).map(unwrap)
        ready <- IO.blocking(ArtControl.hasCandidate(s.root))
        _ = assert(!ready)
        old <- s.art.read
        _ = assertEquals(before.release, old.release)
        _ = assertEquals(old.status(first), ZoneStatus.Closed(at))
        _ = assertEquals(old.status(second), ZoneStatus.Open)
        stale <- s.art.beginReopening(first, before)
        _ = assertEquals(stale, Left(conflict))
        next <- s.applyCandidate.map(unwrap)
        _ = assertNotEquals(before.release, next)
        closed <- s.art.read
        _ = assertEquals(closed.status(first), ZoneStatus.Closed(at))
        _ <- s.open(first).map(unwrap)
        _ <- s.open(first).map(unwrap)
        opened <- s.art.read
        _ = assertEquals(opened.status(first), ZoneStatus.Open)
        _ = assertEquals(opened.release, next)
      yield assert(opened.reopening.isEmpty)
    }
  }

  test("移动场景涉及新旧两区，删除场景保留旧归属供复核") {
    CampusFixtures.withDoors.flatMap(root => start(root)).use { s =>
      for
        before <- s.art.read
        previous = before.campus
        moved = previous.copy(scenes =
          previous.scenes.updated(hall, previous.scenes(hall).copy(zoneId = second)))
        removed = previous.copy(scenes = previous.scenes - hall)
        comparison = ReloadCampusMessage(before, moved)(using s.world)
        _ = assertEquals(comparison.touchedScenes, previous.scenes.map((id, m) => id -> m.zoneId))
        _ <- s.close(first).map(unwrap)
        closed <- s.art.read
        _ = assertEquals(ReloadCampusMessage(closed, removed)(using s.world).touchedScenes.get(hall),
          Some(first))
        blocked <- s.tx.run(ReloadCampusMessage(closed, moved)(using s.world))
        _ = assertEquals(blocked, Left(conflict))
        _ <- s.close(second).map(unwrap)
        both <- s.art.read
        allowed <- s.tx.run(ReloadCampusMessage(both, moved)(using s.world))
      yield assertEquals(unwrap(allowed), both.status)
    }
  }

  test("同一连接重入不会排到发布者之后，取消读者会释放许可") {
    CampusFixtures.withDoors.flatMap(root => start(root)).use { s =>
      for
        entered <- Deferred[IO, Unit]
        check <- Deferred[IO, Unit]
        reentered <- Deferred[IO, Unit]
        reader = new APIMessage[Either[CommandError, Unit]]:
          def plan(connection: Connection): IO[Either[CommandError, Unit]] =
            for
              a <- s.art.pin(connection)
              _ <- entered.complete(())
              _ <- check.get
              b <- s.art.pin(connection)
              _ = assert(a eq b)
              _ <- reentered.complete(())
              _ <- IO.never[Unit]
            yield Right(())
        fiber <- s.tx.run(reader).start
        _ <- entered.get
        writer <- s.art.beginClosing(first).start
        _ <- IO.sleep(40.millis)
        _ <- check.complete(())
        _ <- reentered.get.timeout(3.seconds)
        current <- s.art.read
        _ = assertEquals(current.status(first), ZoneStatus.Open)
        _ <- fiber.cancel
        at <- writer.joinWithNever.timeout(3.seconds).map(unwrap)
        result <- s.art.read
      yield assertEquals(result.status(first), ZoneStatus.Closing(at))
    }
  }

  test("重启继续区域重开待办，不用新候选掩盖损坏的控制记录") {
    CampusFixtures.withDoors.use { root =>
      for
        initial <- start(root, recover = false).use(_.art.read)
        at <- start(root).use { s =>
          for
            cleared <- s.art.read
            _ = assertEquals(cleared.release, initial.release)
            _ = assert(!cleared.pending)
            _ <- s.close(first).map(unwrap)
            expected <- s.art.read
            time <- s.art.beginReopening(first, expected).map(unwrap)
          yield time
        }
        _ <- start(root).use { s =>
          for
            recovered <- s.art.read
            _ = assertEquals(recovered.reopening.get(first), Some(at))
            _ <- s.open(first).map(unwrap)
            opened <- s.art.read
          yield assert(opened.reopening.isEmpty && opened.status(first).isOpen)
        }
        _ <- CampusFixtures.seal(root, "b")
        _ <- IO.blocking(Files.writeString(root.resolve("active.json"), """{"slot":"a","slot":"b"}"""))
        broken <- start(root).use(_ => IO.unit).attempt
      yield assert(broken.isLeft)
    }
  }

  private def now: IO[Timestamp] = IO.realTimeInstant.map(Timestamp.fromInstant)

  private def member(s: Setup, name: String): IO[Actor] =
    val email = Email.parse(s"$name@example.test").fold(fail(_), identity)
    val handle = Handle.parse(name).fold(fail(_), identity)
    val password = Password.parse(UUID.randomUUID().toString).fold(fail(_), identity)
    s.tx.run(RegisterMessage(RegisterRequest(email, password, handle)))
      .map(result => unwrap(result).actor)

  test("更换图集里的显示名，已穿着的编号继续有效") {
    CampusFixtures.packaged.flatMap(root => start(root)).use { s =>
      val runner = SkinId.parse("campus.runner").fold(fail(_), identity)
      for
        player <- member(s, "art_runner")
        change = ChangeSkinRequest(skinId = runner, expected = SkinId.default)
        worn <- s.tx.run(ChangeSkinMessage(player, change)(using s.realtime, s.art)).map(unwrap)
        _ <- edit(s.root.resolve("staging/public/characters/characters.json")) { raw =>
          raw.hcursor.downField("series").downArray.downField("skins").downN(1)
            .downField("name").set("晨跑新装".asJson).top.getOrElse(fail("Missing skin"))
        }
        _ <- CampusFixtures.seal(s.root, "b")
        _ <- s.applyCandidate.map(unwrap)
        skins <- s.tx.run(ListSkinsMessage()(using s.art)).map(unwrap)
        _ = assert(skins.exists(skin => skin.id == runner && skin.name == "晨跑新装"))
        current <- s.tx.run(GetCardMessage(player.account.id)).map(unwrap)
      yield assertEquals(current, worn)
    }
  }

  private def circle(s: Setup, actor: Actor, tile: Tile, settled: Boolean = false): IO[Circle] =
    val seed = new APIMessage[Either[CommandError, Circle]]:
      def plan(connection: Connection): IO[Either[CommandError, Circle]] =
        for
          _ <- s.art.pin(connection)
          at <- now
          conversation <- IO(ConversationId.fromGenerated(UUID.randomUUID()))
          id <- IO(UUID.randomUUID().toString.asJson.as[CircleId].fold(throw _, identity))
          key <- IO(IdempotencyKey.fromGenerated(UUID.randomUUID()))
          name = ChannelName.parse("晚读会").fold(fail(_), identity)
          proposed = Circle(id, conversation, actor.account.id, Location(hall, tile),
            name, CirclePhase.Proposed(at.plusSeconds(30)), List(actor.account.id))
          _ <- ConversationTable.create(connection, conversation, ConversationKind.InCircle(id), at)
          _ <- CircleTable.create(connection, proposed, key, actor.via, at)
          added <- CircleMemberTable.addMember(connection, id, actor.account.id, at)
          _ <- CircleTable.setPhase(connection, id, if settled then CirclePhase.Settled else proposed.phase)
        yield Either.cond(added, if settled then proposed.copy(phase = CirclePhase.Settled) else proposed, conflict)
    s.tx.run(seed).map(unwrap)

  private def lookup(s: Setup, id: CircleId): IO[Circle] =
    val query = new APIMessage[Either[CommandError, Circle]]:
      def plan(connection: Connection): IO[Either[CommandError, Circle]] =
        s.art.pin(connection) *> CircleTable.get(connection, id)
          .map(_.toRight(CommandError.NotFound("circle")))
    s.tx.run(query).map(unwrap)

  test("关区立即消散接纳圈和固定圈，保留成员，换图和中断重开均不复活") {
    CampusFixtures.withDoors.use { root =>
      for
        interrupted <- start(root).use { s =>
          for
            a <- member(s, "art_reader_a")
            b <- member(s, "art_reader_b")
            invalid <- circle(s, a, Tile(2, 3))
            preserved <- circle(s, b, Tile(3, 3), settled = true)
            _ <- s.close(first).map(unwrap)
            closed <- s.art.read
            _ = assert(closed.status(first).isInstanceOf[ZoneStatus.Closed])
            early <- lookup(s, invalid.id)
            fixed <- lookup(s, preserved.id)
            _ = assertEquals(early, invalid.copy(phase = CirclePhase.Dissolved))
            _ = assertEquals(fixed, preserved.copy(phase = CirclePhase.Dissolved))
            _ <- List("staging", "staging/public").traverse_ { base =>
              edit(root.resolve(s"$base/scenes/$hall/map.tmj")) { data =>
                data.hcursor.downField("layers").downArray.downField("data")
                  .downN(3 * 11 + 2).set(2.asJson).top.getOrElse(fail("Missing cell"))
              }
            }
            _ <- CampusFixtures.seal(root, "b")
            _ <- s.applyCandidate.map(unwrap)
            archived <- lookup(s, invalid.id)
            _ = assertEquals(archived.phase, CirclePhase.Dissolved)
            before <- s.art.read
            _ <- s.art.beginReopening(first, before).map(unwrap)
          yield preserved
        }
        _ <- start(root).use { s =>
          val preserved = interrupted
          for
            _ <- s.open(first).map(unwrap)
            resumed <- lookup(s, preserved.id)
            _ = assertEquals(resumed, preserved.copy(phase = CirclePhase.Dissolved))
            _ <- s.open(first).map(unwrap)
            same <- lookup(s, preserved.id)
          yield assertEquals(same.phase, resumed.phase)
        }
      yield ()
    }
  }
