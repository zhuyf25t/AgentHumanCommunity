package ahc.services.social

import ahc.services.agent.api.AgentApi
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.chat.api.{ChatApi, ConversationAccess}
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.*
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{CyclicBarrier, Semaphore}
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.parser.decode
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.sql.{DriverManager, Statement}
import java.time.Instant
import java.util.UUID
import scala.concurrent.duration.*
import scala.util.Using

class CircleSpec extends CatsEffectSuite:
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val center = Tile(50, 37)
  private val nearby = Tile(center.x + 1, center.y)
  private val far = Tile(center.x + 20, center.y)
  private val unnamed = ChannelName.parse("游戏之夜").fold(e => fail(e), identity)
  private def key(): IdempotencyKey = IdempotencyKey(UUID.randomUUID())
  private def ok[A](r: Either[CommandError, A]): A = r.fold(e => fail(s"unexpected $e"), identity)

  private case class Database(xa: Transactor[IO], gate: Semaphore[IO])
  private val db = ResourceSuiteLocalFixture("isolated circle database", Resource.eval(AppConfig.load).flatMap { cfg =>
    val conf = cfg.db
    val schema = "ahc_circle_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](run: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(conf.url, conf.user, conf.password)) { connection =>
        Using.resource(connection.createStatement())(run)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      for
        xa <- admin { st =>
          st.execute("SELECT pg_advisory_lock(16188001)")
          Flyway.configure().dataSource(conf.url, conf.user, conf.password).schemas(schema)
            .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
          val separator = if conf.url.contains("?") then "&" else "?"
          Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${conf.url}${separator}currentSchema=$schema,public",
            conf.user, conf.password, None)
        }
        gate <- Semaphore[IO](1)
      yield Database(xa, gate)
    }
  })
  override def munitFixtures = List(db)

  private def player(index: Int): Actor =
    val name = s"circle_user_$index"
    val email = Email.parse(s"$name@example.invalid").fold(s => fail(s), identity)
    val handle = Handle.parse(name).fold(s => fail(s), identity)
    Actor(Account(AccountId(UUID.randomUUID()), email, handle), ActorKind.Human)

  private case class Scene(people: List[Actor], time: Ref[IO, Timestamp], world: SocialTestWorld,
      social: SocialApi, chat: ChatApi):
    val a = people(0)
    val b = people(1)
    val c = people(2)
    val d = people(3)
    def at(seconds: Long): IO[Unit] = time.set(start.plusSeconds(seconds))
    def move(who: Actor, pos: Tile): IO[Unit] = world.positions.update(views =>
      AvatarView(who.account.id, pos, Facing.S, Controller.Human) :: views.filterNot(_.accountId == who.account.id))
    def offline(who: Actor): IO[Unit] = world.positions.update(_.filterNot(_.accountId == who.account.id))
    def create(k: IdempotencyKey = key()): IO[Circle] = social.createCircle(a, CircleCreateRequest(unnamed, k)).map(ok)
    def accept(who: Actor, circle: Circle) = social.respondCircle(who, CircleRespondRequest(circle.id, true))
    def join(who: Actor, circle: Circle) = social.joinCircle(who, CircleRequest(circle.id))
    def leave(who: Actor, circle: Circle) = social.leaveCircle(who, CircleRequest(circle.id))
    def openness(who: Actor, circle: Circle, setting: Openness) =
      social.setOpenness(who, CircleOpennessRequest(circle.id, setting))
    def say(who: Actor, circle: Circle, text: String) =
      val msg = MessageBody.parse(text).fold(e => fail(e), identity)
      chat.send(who, SendRequest(circle.conversation, msg, key()))
    def history(who: Actor, circle: Circle) = chat.history(who, circle.conversation, None, 50)
    def messages(circle: Circle): IO[List[String]] = history(a, circle).map(r => ok(r).reverse.map(_.body.value))
    def phase(circle: Circle): IO[String] =
      sql"SELECT phase FROM circles WHERE id = ${circle.id.value}".query[String].unique.transact(db().xa)
    def members(circle: Circle): IO[Set[UUID]] =
      sql"SELECT account_id FROM circle_members WHERE circle_id = ${circle.id.value}".query[UUID].to[List]
        .map(_.toSet).transact(db().xa)
    def invitations(circle: Circle): IO[Long] =
      sql"SELECT count(*) FROM invitations WHERE subject = 'circle' AND subject_id = ${circle.id.value}"
        .query[Long].unique.transact(db().xa)
    def settled: IO[Circle] =
      for
        circle <- create()
        _ <- accept(b, circle).map(ok)
        _ <- accept(c, circle).map(ok)
        _ <- at(120) *> social.sweepCircles
        rel <- social.relations(a)
      yield rel.circles.find(_.id == circle.id).get

  private def scene: IO[Scene] =
    val users = (1 to 8).toList.map(player)
    val xa = db().xa
    for
      // Every sweep/nearby query sees only this case's circles, including when MUnit schedules cases together.
      _ <- sql"TRUNCATE accounts, conversations CASCADE".update.run.transact(xa)
      _ <- users.traverse_ { actor =>
        val acc = actor.account
        sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
              VALUES (${acc.id.value}, ${acc.email.value}, ${acc.handle.value}, 'unused', now())""".update.run
      }.transact(xa)
      time <- Ref.of[IO, Timestamp](start)
      positions <- Ref.of[IO, List[AvatarView]](users.zipWithIndex.map { (actor, i) =>
        AvatarView(actor.account.id, if i == 0 then center else if i < 3 then nearby else far, Facing.S, Controller.Human)
      })
      balances <- Ref.of[IO, Map[AccountId, Mp]](Map.empty)
      world = new SocialTestWorld(positions, balances)
      internal = ChatApi.live(xa, ConversationAccess.denyAll, time.get)
      social <- SocialApi.live(xa, internal, world, time.get)
    yield Scene(users, time, world, social, ChatApi.live(xa, social.access, time.get))

  private def scenario(title: String)(run: Scene => IO[Unit]): Unit =
    test(title) { db().gate.permit.use(_ => scene.flatMap(run)) }

  scenario("K1 creation charges 15 MP and invites only unblocked players inside the circle") { s =>
    for
      _ <- s.move(s.a, Tile(50, 37))
      _ <- s.move(s.b, Tile(center.x + 4, center.y))
      _ <- s.move(s.c, Tile(center.x + 5, center.y))
      _ <- s.move(s.d, Tile(center.x + 2, center.y))
      _ <- s.social.block(s.d, OtherRequest(s.a.account.id)).map(ok)
      before <- s.world.balance(s.a.account.id)
      circle <- s.create()
      after <- s.world.balance(s.a.account.id)
      invites <- List(s.b, s.c, s.d).traverse(p => s.social.relations(p).map(_.incoming))
      history <- s.history(s.a, circle).map(ok)
    yield
      assertEquals(after.value, before.value - 15)
      assertEquals(circle.center, Tile(50, 37))
      assertEquals(circle.phase, CirclePhase.Proposed(start.plusSeconds(60)))
      assertEquals(circle.members, List(s.a.account.id))
      val expected = Invitation(s.a.account.id, s.b.account.id, InvitationSubject.ToCircle(circle.id), None)
      assertEquals(invites, List(List(expected), Nil, Nil))
      assertEquals(history.map(m => (m.seq.value, m.author, m.body.value)),
        List((1L, Author.System, s"${s.a.account.handle.value} 画了一个圈「${unnamed.value}」")))
  }

  scenario("K2 concurrent replay shares one circle and one charge; a distinct key creates another circle") { s =>
    val k = key()
    for
      before <- s.world.balance(s.a.account.id)
      gate <- CyclicBarrier[IO](2)
      circles <- List.fill(2)(k).parTraverse(once => gate.await *> s.create(once))
      firstBalance <- s.world.balance(s.a.account.id)
      second <- s.create()
      _ <- s.at(60) *> s.social.sweepCircles
      replay <- s.create(k)
      after <- s.world.balance(s.a.account.id)
    yield
      assertEquals(circles.distinct.length, 1)
      assertEquals(firstBalance.value, before.value - 15)
      assert(second.id != circles.head.id)
      assert(second.conversation != circles.head.conversation)
      assertEquals(replay.id, circles.head.id)
      assertEquals(replay.phase, CirclePhase.Dissolved)
      assertEquals(after.value, before.value - 30)
  }

  scenario("K3 expiry at exactly 60s dissolves a proposed circle, clears invitations, posts once") { s =>
    for
      circle <- s.create()
      _ <- s.at(59) *> s.social.sweepCircles
      before <- s.phase(circle)
      _ <- s.at(60) *> s.social.sweepCircles *> s.social.sweepCircles
      after <- s.phase(circle)
      pending <- s.invitations(circle)
      missed <- s.social.requests(s.b)
      response <- s.accept(s.b, circle)
      text <- s.messages(circle)
    yield
      assertEquals(before, "proposed")
      assertEquals(after, "dissolved")
      assertEquals(pending, 0L)
      assertEquals(missed.missed.map(m => (m.invitation.subject, m.invitation.expiresAt, m.expiredAt)),
        List((InvitationSubject.ToCircle(circle.id), None, start.plusSeconds(60))))
      assertEquals(response.swap.toOption, Some(CommandError.NotFound("invitation")))
      assertEquals(text.count(_ == "圈已消散"), 1)
  }

  scenario("K4 first acceptance starts forming and the next acceptance preserves the deadline") { s =>
    for
      _ <- s.move(s.d, nearby)
      circle <- s.create()
      _ <- s.at(5) *> s.move(s.b, far)
      first <- s.accept(s.b, circle).map(ok)
      _ <- s.move(s.b, nearby) *> s.social.sweepCircles
      _ <- s.at(10)
      next <- s.accept(s.c, circle).map(ok)
      declined <- s.social.respondCircle(s.d, CircleRespondRequest(circle.id, false)).map(ok)
      late <- s.accept(s.d, circle)
      text <- s.messages(circle)
    yield
      assertEquals(first.phase, circle.phase)
      assertEquals(first.members.toSet, Set(s.a.account.id))
      assertEquals(next.phase, CirclePhase.Forming(start.plusSeconds(125)))
      assertEquals(next.members.toSet, Set(s.a.account.id, s.b.account.id, s.c.account.id))
      assertEquals(declined.members.toSet, next.members.toSet)
      assertEquals(late.swap.toOption, Some(CommandError.NotFound("invitation")))
      assertEquals(text.drop(1), List(s"${s.b.account.handle.value} 加入了圈", s"${s.c.account.handle.value} 加入了圈"))
  }

  scenario("K5 at the forming deadline only three present members settle a circle") { s =>
    for
      large <- s.create()
      small <- s.create()
      _ <- List(large, small).traverse_(circle => s.accept(s.b, circle).map(ok))
      _ <- s.accept(s.c, large).map(ok)
      _ <- s.at(119) *> s.social.sweepCircles
      before <- s.phase(large)
      _ <- s.at(120) *> s.social.sweepCircles
      circles <- s.social.relations(s.a).map(_.circles)
      smallPhase <- s.phase(small)
      largeMessages <- s.messages(large)
      smallMessages <- s.messages(small)
    yield
      assertEquals(before, "forming")
      assertEquals(circles.map(c => (c.id, c.phase)), List((large.id, CirclePhase.Settled(Openness.Closed))))
      assertEquals(smallPhase, "dissolved")
      assertEquals(largeMessages.last, "圈凝固为黄圈")
      assertEquals(smallMessages.last, "圈已消散")
  }

  scenario("K6 scatter grace resets after 29s of absence and dissolves only after 30 continuous seconds") { s =>
    for
      circle <- s.create()
      _ <- s.accept(s.b, circle).map(ok)
      _ <- s.at(1) *> s.move(s.b, far) *> s.social.sweepCircles
      _ <- s.at(30) *> s.move(s.b, nearby) *> s.social.sweepCircles
      recovered <- s.phase(circle)
      _ <- s.at(31) *> s.offline(s.b) *> s.social.sweepCircles
      _ <- s.at(60) *> s.social.sweepCircles
      grace <- s.phase(circle)
      _ <- s.at(61) *> s.social.sweepCircles
      finalPhase <- s.phase(circle)
    yield
      assertEquals(recovered, "forming")
      assertEquals(grace, "forming")
      assertEquals(finalPhase, "dissolved")
  }

  scenario("K7 circle chat enforces membership, phase and range; members can read after dissolution") { s =>
    for
      circle <- s.create()
      before <- s.world.balance(s.a.account.id)
      sent <- s.say(s.a, circle, "hello").map(ok)
      afterSend <- s.world.balance(s.a.account.id)
      _ <- s.move(s.a, far)
      outside <- s.say(s.a, circle, "outside")
      history <- s.history(s.a, circle).map(ok)
      _ <- s.offline(s.a)
      offline <- s.say(s.a, circle, "offline")
      outsiderRead <- s.history(s.b, circle)
      outsiderWrite <- s.say(s.b, circle, "not a member")
      _ <- s.at(60) *> s.social.sweepCircles
      gone <- s.say(s.a, circle, "gone")
      stillReadable <- s.history(s.a, circle).map(ok)
      finalMp <- s.world.balance(s.a.account.id)
    yield
      assertEquals(afterSend.value, before.value - 1)
      assertEquals(finalMp, afterSend)
      assertEquals(history.head, sent)
      assertEquals(outside.swap.toOption, Some(CommandError.OutOfRange(4.0)))
      assertEquals(offline.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assertEquals(outsiderRead.swap.toOption, Some(CommandError.Forbidden("conversation")))
      assertEquals(outsiderWrite.swap.toOption, Some(CommandError.Forbidden("conversation")))
      assertEquals(gone.swap.toOption, Some(CommandError.Conflict("circleDissolved")))
      assertEquals(stillReadable.head.body.value, "圈已消散")
  }

  scenario("K8 joining requires an open settled circle, presence, range, and a new member") { s =>
    for
      circle <- s.create()
      _ <- s.accept(s.b, circle).map(ok)
      _ <- s.accept(s.c, circle).map(ok)
      _ <- s.move(s.d, nearby)
      forming <- s.join(s.d, circle)
      _ <- s.at(120) *> s.social.sweepCircles
      closed <- s.join(s.d, circle)
      _ <- s.openness(s.a, circle, Openness.Open).map(ok)
      _ <- s.move(s.d, far)
      distant <- s.join(s.d, circle)
      _ <- s.offline(s.d)
      offline <- s.join(s.d, circle)
      _ <- s.move(s.d, Tile(center.x + 4, center.y))
      joined <- s.join(s.d, circle).map(ok)
      repeated <- s.join(s.d, circle)
      text <- s.messages(circle)
    yield
      assertEquals(forming.swap.toOption, Some(CommandError.Forbidden("circleClosed")))
      assertEquals(closed.swap.toOption, Some(CommandError.Forbidden("circleClosed")))
      assertEquals(distant.swap.toOption, Some(CommandError.OutOfRange(4.0)))
      assertEquals(offline.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assert(joined.members.contains(s.d.account.id))
      assertEquals(repeated.swap.toOption, Some(CommandError.Conflict("alreadyMember")))
      assertEquals(text.last, s"${s.d.account.handle.value} 加入了圈")
  }

  scenario("K9 leaving revokes read and write access; the final departure dissolves immediately") { s =>
    for
      circle <- s.create()
      _ <- s.accept(s.b, circle).map(ok)
      _ <- s.leave(s.b, circle).map(ok)
      again <- s.leave(s.b, circle)
      read <- s.history(s.b, circle)
      write <- s.say(s.b, circle, "left")
      text <- s.messages(circle)
      _ <- s.leave(s.a, circle).map(ok)
      phase <- s.phase(circle)
      members <- s.members(circle)
    yield
      assertEquals(again.swap.toOption, Some(CommandError.Conflict("notMember")))
      assertEquals(read.swap.toOption, Some(CommandError.Forbidden("conversation")))
      assertEquals(write.swap.toOption, Some(CommandError.Forbidden("conversation")))
      assertEquals(text.last, s"${s.b.account.handle.value} 离开了圈")
      assertEquals(phase, "dissolved")
      assert(members.isEmpty)
  }

  scenario("K10 creator alone renames or changes openness; changes produce the specified system records") { s =>
    for
      circle <- s.create()
      name = ChannelName.parse("夜读").fold(s => fail(s), identity)
      denied <- s.social.renameCircle(s.b, CircleRenameRequest(circle.id, name))
      early <- s.openness(s.a, circle, Openness.Open)
      renamed <- s.social.renameCircle(s.a, CircleRenameRequest(circle.id, name)).map(ok)
      _ <- s.accept(s.b, circle).map(ok) *> s.accept(s.c, circle).map(ok)
      _ <- s.at(120) *> s.social.sweepCircles
      forbidden <- s.openness(s.b, circle, Openness.Open)
      open <- s.openness(s.a, circle, Openness.Open).map(ok)
      closed <- s.openness(s.a, circle, Openness.Closed).map(ok)
      text <- s.messages(circle)
      _ <- s.at(120 + 72 * 3600 + 1) *> s.social.sweepCircles
      gone <- s.social.renameCircle(s.a, CircleRenameRequest(circle.id, name))
    yield
      assertEquals(denied.swap.toOption, Some(CommandError.Forbidden("notCreator")))
      assertEquals(early.swap.toOption, Some(CommandError.Conflict("notSettled")))
      assertEquals(renamed.name, name)
      assertEquals(forbidden.swap.toOption, Some(CommandError.Forbidden("notCreator")))
      assertEquals(open.phase, CirclePhase.Settled(Openness.Open))
      assertEquals(closed.phase, CirclePhase.Settled(Openness.Closed))
      assert(text.contains(s"${s.a.account.handle.value} 把圈改名为「${name.value}」"))
      assertEquals(text.takeRight(2), List("圈已设为开放", "圈已设为不开放"))
      assertEquals(gone.swap.toOption, Some(CommandError.Conflict("circleDissolved")))
  }

  scenario("K11 idle expiration uses the last message including system activity, not the creation time") { s =>
    for
      stale <- s.create()
      active <- s.create()
      _ <- List(stale, active).traverse_(circle => s.accept(s.b, circle).map(ok) *> s.accept(s.c, circle).map(ok))
      _ <- s.at(120) *> s.social.sweepCircles
      _ <- s.at(181) *> s.openness(s.a, active, Openness.Open).map(ok)
      _ <- s.at(120 + 72 * 3600 + 1) *> s.social.sweepCircles
      oldPhase <- s.phase(stale)
      youngPhase <- s.phase(active)
    yield
      assertEquals(oldPhase, "dissolved")
      assertEquals(youngPhase, "settled")
  }

  scenario("K12 relations show current circles and invitations; inbox retains dissolved circle history") { s =>
    for
      circle <- s.create()
      beforeA <- s.social.relations(s.a)
      beforeB <- s.social.relations(s.b)
      entry <- s.chat.inbox(s.a)
      _ <- s.at(60) *> s.social.sweepCircles
      after <- s.social.relations(s.a)
      historical <- s.chat.inbox(s.a)
      hidden <- s.chat.inbox(s.b)
    yield
      val subject = InvitationSubject.ToCircle(circle.id)
      assertEquals(beforeA.circles.map(_.id), List(circle.id))
      assert(beforeA.outgoing.exists(i => i.to == s.b.account.id && i.subject == subject))
      assert(beforeB.incoming.exists(i => i.from == s.a.account.id && i.subject == subject))
      assertEquals(entry.map(i => (i.conversation, i.channel)), List((circle.conversation, ConversationKind.InCircle(circle.id))))
      assertEquals(historical.map(_.channel), List(ConversationKind.InCircle(circle.id)))
      assert(after.circles.isEmpty && hidden.isEmpty)
  }

  scenario("K13 accepting at expiration races sweep without producing a partial membership or duplicate transition") { s =>
    for
      circle <- s.create()
      _ <- s.at(60)
      startBoth <- CyclicBarrier[IO](2)
      result <- (startBoth.await *> s.accept(s.b, circle), startBoth.await *> s.social.sweepCircles).parTupled
      phase <- s.phase(circle)
      members <- s.members(circle)
      text <- s.messages(circle)
      pendingForB <- sql"""SELECT count(*) FROM invitations WHERE subject = 'circle' AND subject_id = ${circle.id.value}
                          AND to_id = ${s.b.account.id.value}""".query[Long].unique.transact(db().xa)
    yield
      assertEquals(pendingForB, 0L)
      result._1 match
        case Left(err) =>
          assertEquals(err, CommandError.NotFound("invitation"))
          assertEquals(phase, "dissolved")
          assertEquals(members, Set(s.a.account.id.value))
          assertEquals(text.drop(1), List("圈已消散"))
        case Right(value) =>
          assertEquals(value.phase, CirclePhase.Forming(start.plusSeconds(180)))
          assertEquals(phase, "forming")
          assertEquals(members, Set(s.a.account.id.value, s.b.account.id.value))
          assertEquals(text.drop(1), List(s"${s.b.account.handle.value} 加入了圈"))
  }

  scenario("056 A4 invitation permissions, visibility, blocks, duplicates, replay, and entry after acceptance") { s =>
    val insideSight = Tile(center.x + 6, center.y)
    def invite(from: Actor, to: Actor, c: Circle, k: IdempotencyKey = key()) =
      s.social.inviteCircle(from, CircleInviteRequest(c.id, to.account.id, k))
    for
      c <- s.create()
      proposed <- invite(s.a, s.d, c)
      _ <- s.accept(s.b, c).map(ok)
      _ <- s.move(s.d, insideSight)
      stranger <- invite(s.d, s.a, c)
      notVisible <- invite(s.b, s.people(4), c)
      member <- invite(s.a, s.b, c)
      _ <- s.social.block(s.d, OtherRequest(s.b.account.id)).map(ok)
      blocked <- invite(s.b, s.d, c)
      _ <- s.social.unblock(s.d, OtherRequest(s.b.account.id)).map(ok)
      k = key()
      sent <- invite(s.b, s.d, c, k).map(ok)
      duplicate <- invite(s.a, s.d, c)
      accepted <- s.accept(s.d, c).map(ok)
      replay <- invite(s.b, s.d, c, k).map(ok)
      _ <- s.move(s.d, nearby) *> s.social.sweepCircles
      joined <- s.members(c)
      messages <- s.messages(c)
      _ <- s.at(120) *> s.social.sweepCircles
      _ <- s.move(s.people(4), insideSight)
      closed <- invite(s.b, s.people(4), c)
      owner <- invite(s.a, s.people(4), c)
      _ <- s.openness(s.a, c, Openness.Open).map(ok)
      _ <- s.move(s.people(5), insideSight)
      open <- invite(s.b, s.people(5), c)
    yield
      assertEquals(proposed.swap.toOption, Some(CommandError.Forbidden("closed circle")))
      assertEquals(stranger.swap.toOption, Some(CommandError.Forbidden("not a member")))
      assertEquals(notVisible.swap.toOption, Some(CommandError.OutOfRange(GameRules.default.visionRadius)))
      assertEquals(member.swap.toOption, Some(CommandError.Conflict("alreadyMember")))
      assertEquals(blocked.swap.toOption, Some(CommandError.Forbidden("blocked")))
      assertEquals(duplicate.swap.toOption, Some(CommandError.Conflict("invitationPending")))
      assertEquals(sent.expiresAt, None)
      assertEquals(replay, sent)
      assert(!accepted.members.contains(s.d.account.id))
      assert(joined(s.d.account.id.value))
      assertEquals(messages.count(_ == s"${s.d.account.handle.value} 加入了圈"), 1)
      assertEquals(closed.swap.toOption, Some(CommandError.Forbidden("closed circle")))
      assert(owner.isRight && open.isRight)
  }

  // Hold a real row lock until PostgreSQL reports a joining transaction blocked behind its owning PID.
  private def whileCircleLocked[A](id: CircleId)(join: IO[A]): IO[A] =
    val xa = db().xa
    def waiter(holder: Int): IO[Unit] =
      sql"""SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                           WHERE wait_event_type = 'Lock' AND state = 'active'
                             AND query ILIKE '%circles%' AND query ~* 'for[[:space:]]+update'
                             AND $holder = ANY(pg_blocking_pids(pid)))"""
        .query[Boolean].unique.transact(xa).flatMap(found => if found then IO.unit else IO.sleep(25.millis) *> waiter(holder))
    Deferred[IO, Unit].flatMap { startJoin =>
      Resource.make((startJoin.get *> join).start)(_.cancel).use { fiber =>
        xa.liftF { lift =>
          for
            holder <- sql"SELECT pg_backend_pid()".query[Int].unique
            _ <- sql"SELECT id FROM circles WHERE id = ${id.value} FOR UPDATE".query[UUID].unique
            _ <- lift(startJoin.complete(()) *> waiter(holder).timeout(12.seconds))
          yield ()
        } *> fiber.joinWithNever
      }
    }

  scenario("K13 concurrent open joins wait for the circle row lock and create five distinct memberships and messages") { s =>
    for
      circle <- s.settled
      _ <- s.openness(s.a, circle, Openness.Open).map(ok)
      entrants = s.people.drop(3)
      _ <- entrants.traverse_(s.move(_, nearby))
      startAll <- CyclicBarrier[IO](entrants.size)
      joined <- whileCircleLocked(circle.id) {
        entrants.parTraverse(actor => startAll.await *> s.join(actor, circle).map(ok))
      }
      members <- s.members(circle)
      text <- s.messages(circle)
    yield
      assertEquals(joined.size, 5)
      assertEquals(members, s.people.map(_.account.id.value).toSet)
      entrants.foreach(actor => assertEquals(text.count(_ == s"${actor.account.handle.value} 加入了圈"), 1))
  }

  scenario("K14 all seven circle routes require authentication and every write requires CSRF") { s =>
    for
      session <- SessionSecret.generate
      _ <- sql"""INSERT INTO human_sessions(token_hash,account_id,expires_at)
                 VALUES (${SessionSecret.digest(session)}, ${s.a.account.id.value}, now() + interval '1 day')"""
        .update.run.transact(db().xa)
      builder <- WebSocketBuilder2[IO]
      _ <- Gateway.live(s.world, GatewayTiming.from(GameRules.default)).use { gateway =>
        val identity = IdentityApi.live(db().xa)
        val app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(db().xa), s.world, gateway, s.chat, s.social,
          AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
        val id = CircleId(UUID.randomUUID())
        val writes = List(
          "create" -> CircleCreateRequest(unnamed, key()).asJson,
          "respond" -> CircleRespondRequest(id, true).asJson,
          "join" -> CircleRequest(id).asJson, "leave" -> CircleRequest(id).asJson,
          "rename" -> CircleRenameRequest(id, unnamed).asJson, "openness" -> CircleOpennessRequest(id, Openness.Open).asJson
        )
        def uri(path: String): Uri = Uri.unsafeFromString(s"/api/v1/social/circle/$path")
        def check(req: Request[IO], code: Int, expected: CommandError): IO[Unit] =
          app.run(req).flatMap(r => r.as[String].map { raw =>
            assertEquals(r.status.code, code)
            assertEquals(decode[CommandError](raw).toOption, Some(expected))
          })
        val cookie = Header.Raw(CIString("Cookie"), s"ahc_session=${session.value}")
        val csrf = Header.Raw(CIString("X-AHC-CSRF"), "1")
        check(Request[IO](Method.GET, uri("nearby")), 401, CommandError.Unauthenticated) *>
          writes.traverse_ { (path, data) =>
            val req = Request[IO](Method.POST, uri(path)).withEntity(data.noSpaces)
              .putHeaders(Header.Raw(CIString("Content-Type"), "application/json"))
            check(req.putHeaders(csrf), 401, CommandError.Unauthenticated) *>
              check(req.putHeaders(cookie), 403, CommandError.Forbidden("csrf"))
          }
      }
    yield ()
  }

  scenario("K16 nearby includes both phases inside the rectangular view, ordered by distance and circle id") { s =>
    for
      yellow <- s.settled
      _ <- s.move(s.d, Tile(center.x + 6, center.y + 8))
      _ <- s.move(s.a, Tile(center.x + 4, center.y + 8))
      green <- s.create()
      _ <- s.move(s.a, Tile(center.x + 17, center.y + 21))
      outside <- s.create()
      _ <- s.move(s.a, Tile(center.x + 6, center.y + 8))
      dissolved <- s.create()
      _ <- s.leave(s.a, dissolved).map(ok)
      before <- s.world.balance(s.d.account.id)
      seen <- s.social.nearbyCircles(s.d).map(ok)
      tie <- s.create()
      tie2 <- s.create()
      afterTies <- s.social.nearbyCircles(s.d).map(ok)
      after <- s.world.balance(s.d.account.id)
      _ <- s.offline(s.d)
      lost <- s.social.nearbyCircles(s.d)
    yield
      assertEquals(seen.map(_.id), List(green.id, yellow.id))
      assert(!seen.exists(c => c.id == outside.id || c.id == dissolved.id))
      assertEquals(afterTies.map(_.id), List(tie.id, tie2.id).sortBy(_.value.toString) ++ List(green.id, yellow.id))
      assertEquals(after, before)
      assertEquals(lost.swap.toOption, Some(CommandError.Conflict("notInWorld")))
  }
