package services.social

import cats.effect.IO
import cats.syntax.all.*
import io.circe.{Decoder, Json}
import io.circe.syntax.*
import java.util.UUID
import scala.compiletime.testing.typeChecks
import scala.concurrent.duration.*
import services.chat.api.SendMessage
import services.chat.objects.*
import services.chat.tables.{ConversationTable, MessageTable}
import services.identity.objects.*
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.social.api.*
import services.social.objects.*
import services.social.tables.*
import services.social.utils.{FriendshipRules, GreetingOpenings, InvitationFlow}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.{WorldFixture, WorldTestPlacement}
import services.world.api.{EnterWorldMessage, GetAtlasMessage, GetAvatarsMessage, GetSelfStatusMessage, WorldRuntime}
import services.world.objects.{EnterWorldRequest, GameRules, Location, Mp, SceneId, Tile, ZoneId}

final class RelationshipSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 3.minutes
  private val fixture = ResourceSuiteLocalFixture("social world",
    WorldFixture.resource(GameRules.default.copy(mpRegenPerSec = 0, pendingRequestCap = 2)))
  override def munitFixtures = List(fixture)

  private def success[E, A](result: Either[E, A]): A =
    result.fold(error => fail(error.toString), identity)

  private def fresh[A: Decoder]: A =
    success(Json.fromString(UUID.randomUUID().toString).as[A])

  private def run[A](call: APIMessage[Either[CommandError, A]]): IO[A] =
    fixture().tx.run(call).map(success(_))

  private def write[A](body: Connection => IO[A]): IO[A] =
    fixture().tx.run[A](connection => body(connection).map(Right(_))).map(success(_))

  private def account(connection: Connection, name: String): IO[AccountId] =
    val id = fresh[AccountId]
    val account = Account(id,
      success(Email.parse(s"$name@social.example")), success(Handle.parse(name)))
    AccountTable.insert(connection, account, UUID.randomUUID().toString)
      .flatMap(ok => IO(assert(ok))).as(id)

  test("边界按当前格与场景判断，好友回应不能使用圈或群主题") {
    val a = success(SceneId.parse("hall"))
    val b = success(SceneId.parse("lobby"))
    val origin = Some(Location(a, Tile(1, 1)))
    def inRange(scene: SceneId, x: Int) =
      FriendshipRules.nearby(origin, Some(Location(scene, Tile(x, 1))), GameRules.default)
    assert(inRange(a, 5).isRight)
    assertEquals(inRange(a, 6), Left(CommandError.OutOfRange(4.0)))
    assertEquals(inRange(b, 1), Left(CommandError.OutOfRange(4.0)))
    assertEquals(FriendshipRules.nearby(None, origin, GameRules.default),
      Left(CommandError.Conflict(ConflictReason.NotInWorld)))
    assert(typeChecks("""
      import services.social.tables.InvitationTable
      import services.social.objects.InvitationSubject
      import services.identity.objects.AccountId
      import services.system.api.Connection
      (c: Connection, a: AccountId, b: AccountId) =>
        InvitationTable.close(c, a, b, InvitationSubject.Acquaint, true)
        InvitationTable.close(c, a, b, InvitationSubject.Promote, false)
    """))
    assert(!typeChecks("""
      import services.social.tables.InvitationTable
      import services.social.objects.*
      import services.identity.objects.AccountId
      import services.system.api.Connection
      (c: Connection, a: AccountId, b: AccountId, id: CircleId) =>
        InvitationTable.close(c, a, b, InvitationSubject.ToCircle(id), true)
    """))
    assert(!typeChecks("""
      import services.social.tables.InvitationTable
      import services.social.objects.*
      import services.identity.objects.AccountId
      import services.system.api.Connection
      (c: Connection, a: AccountId, b: AccountId, id: GroupId) =>
        InvitationTable.close(c, a, b, InvitationSubject.ToGroup(id), true)
    """))
    val response = RespondRequest(fresh[AccountId], InvitationSubject.Acquaint, accept = true)
    val wrong = InvitationSubject.ToGroup(fresh[GroupId])
    assertEquals(response.asJson.as[RespondRequest].toOption, Some(response))
    assert(response.asJson.mapObject(_.add("subject", (wrong: InvitationSubject).asJson))
      .as[RespondRequest].isLeft)
    assert(response.asJson.mapObject(_.add("subject",
      Json.obj("kind" -> "Acquaint".asJson, "group" -> fresh[GroupId].asJson)))
      .as[RespondRequest].isLeft)
  }

  test("并发互邀只扣一次，原键重试不触发写入，升级按真实作者和会话计数") {
    val env = fixture()
    given Transactions = env.tx
    given WorldRuntime = env.world
    given SocialRuntime = env.social
    given RealtimeRuntime = env.realtime
    given KeyedLocks[ConversationId] = env.locks
    val pilots = (env.pilot("social_user_a"), env.pilot("social_user_b")).tupled
    def enter(actor: Actor, lease: PilotLeaseId): IO[Unit] =
      for
        atlas <- run(GetAtlasMessage(actor))
        request = EnterWorldRequest(success(ZoneId.parse("auditorium")), atlas.revision)
        _ <- run(EnterWorldMessage(actor, request, Some(lease)))
      yield ()
    def mp(actor: Actor, n: Double): IO[Unit] =
      run(GetSelfStatusMessage(actor.account.id)).map { s =>
        assertEquals(s.map(_.mp), Some(success(Mp.parse(n))))
      }
    pilots.use { case ((a, pa), (b, pb)) =>
      val x = a.account.id
      val y = b.account.id
      val k = fresh[IdempotencyKey]
      val greet = AcquaintMessage(a, y, k, None)
      val other = AcquaintMessage(b, x, fresh[IdempotencyKey], None)
      val respond = RespondFriendMessage(b, x, InvitationSubject.Acquaint, true)
      val line = success(MessageBody.parse("你好"))
      for
        _ <- assertIO(env.tx.run(greet), Left(CommandError.Conflict(ConflictReason.NotInWorld)))
        _ <- enter(a, pa)
        _ <- enter(b, pb)
        _ <- WorldTestPlacement.cluster(env.world, List(x, y))
        _ <- mp(a, 80)
        first <- (run(greet), run(other)).parTupled.timeout(20.seconds)
        _ <- assertIO(run(greet), first._1)
        _ <- assertIO(run(other), first._2)
        _ <- assertIO(env.tx.run(AcquaintMessage(a, fresh[AccountId], k, None)),
          Left(CommandError.Conflict(ConflictReason.IdempotencyKey)))
        _ <- assertIO(env.tx.run(respond), Left(CommandError.NotFound("invitation")))
        _ <- mp(a, 72)
        _ <- mp(b, 72)
        initial <- run(GetRelationsMessage(x))
        _ = assertEquals(initial.friends.map(_.other), List(y))
        _ = assert(initial.incoming.isEmpty && initial.outgoing.isEmpty)
        id = initial.friends.head.conversation
        history <- write(c => MessageTable.history(c, x, id, None, 10))
        _ = assertEquals(history.map(_.author), List(Author.System))
        _ <- List(a, b, a, b, a).traverse_(sender =>
          run(SendMessage(sender, id, line, fresh[IdempotencyKey])))
        progress <- run(GetRelationsMessage(x))
        _ = assertEquals(progress.friends.head.progress, Some(PromoteProgress(3, 2, 3)))
        _ <- assertIO(env.tx.run(PromoteMessage(a, y)), Left(CommandError.Conflict(ConflictReason.NotEligible)))
        _ <- run(SendMessage(b, id, line, fresh[IdempotencyKey]))
        _ <- run(PromoteMessage(a, y))
        _ <- List(true, false).traverse_ { accept =>
          assertIO(env.tx.run(RespondFriendMessage(b.copy(via = ActorKind.Agent), x,
            InvitationSubject.Promote, accept)), Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
        }
        inbox <- run(GetRequestsMessage(b))
        _ = assertEquals(inbox.pending.map(_.subject), List(InvitationSubject.Promote))
        accept = RespondFriendMessage(b, x, InvitationSubject.Promote, true)
        attempts <- (env.tx.run(accept), env.tx.run(accept)).parTupled
        _ = assertEquals(List(attempts._1, attempts._2).count(_.isRight), 1)
        permanent <- run(GetRelationsMessage(x))
        _ = assertEquals(permanent.friends, List(Friendship(y, id, FriendTier.Permanent, None)))
        _ <- run(BlockMessage(a, y))
        _ <- run(BlockMessage(a, y))
        _ <- run(BlockMessage(b, x))
        _ <- run(UnblockMessage(a, y))
        _ <- assertIO(env.tx.run(CheckConversationAccessMessage(a, id, AccessMode.Read)),
          Left(CommandError.Forbidden(ForbiddenReason.Conversation)))
        _ <- assertIO(env.tx.run(AcquaintMessage(a, y, fresh[IdempotencyKey], None)),
          Left(CommandError.Forbidden(ForbiddenReason.Blocked)))
        _ <- run(UnblockMessage(b, x))
        _ <- assertIO(run(ConversationAudienceMessage(id)), Nil)
        views <- run(GetAvatarsMessage())
        _ = assert(Set(x, y).subsetOf(views.map(_.accountId).toSet))
        _ <- checkOpenings(a, b, id)
      yield ()
    }
  }

  private def checkOpenings(a: Actor, b: Actor, old: ConversationId)(
    using tx: Transactions, world: WorldRuntime, realtime: RealtimeRuntime,
    social: SocialRuntime, locks: KeyedLocks[ConversationId]
  ): IO[Unit] =
    val from = a.account.id
    val to = b.account.id
    val greeting = success(MessageBody.parse("前一轮"))
    val replacement = success(MessageBody.parse("第二句"))
    val key = fresh[IdempotencyKey]
    def send(line: MessageBody, nonce: IdempotencyKey = fresh[IdempotencyKey]) =
      run(AcquaintMessage(a, to, nonce, Some(line)))
    def answer(accept: Boolean) =
      run(RespondFriendMessage(b, from, InvitationSubject.Acquaint, accept))
    def delivered(id: ConversationId): IO[List[Message]] =
      write(c => MessageTable.history(c, from, id, None, 10)).flatMap { items =>
        if items.size < 2 then IO.sleep(40.millis) *> IO.defer(delivered(id))
        else IO.pure(items)
      }
    for
      _ <- send(greeting)
      _ <- answer(false)
      _ <- social.openings.get.map(entries => assert(entries.isEmpty))
      held <- send(greeting)
      _ <- assertIO(send(replacement, key), held)
      _ <- assertIO(send(greeting, key), held)
      updated <- answer(true)
      id = updated.friends.head.conversation
      _ = assertNotEquals(id, old)
      lines <- delivered(id).timeout(10.seconds)
      _ = assertEquals(lines.filter(_.author != Author.System).map(_.body), List(replacement))
      _ <- social.openings.get.map(entries => assert(entries.isEmpty))
    yield ()

  test("22 份申请按到达顺序补位，期限从实际送达计算，错过记录保留整七天") {
    val start = success(Timestamp.parse("2025-02-10T12:15:20Z"))
    write { c =>
      for
        _ <- BlockTableInitializer.initialize(c)
        _ <- InvitationTableInitializer.initialize(c)
        _ <- MissedRequestTableInitializer.initialize(c)
        _ <- FriendshipTableInitializer.initialize(c)
        _ <- SocialInviteReceiptTableInitializer.initialize(c)
        to <- account(c, "queue_target")
        players <- (1 to 22).toList.traverse(i => account(c, s"queue_$i"))
        _ <- AccountTable.lock(c, to)
        _ <- players.traverse_(sender =>
          InvitationTable.enqueue(c, Invitation(sender, to, InvitationSubject.Acquaint, None)))
        first <- InvitationTable.admit(c, to, 20, start.plusSeconds(600))
        _ = assertEquals(first.map(_.from), players.take(20))
        _ <- assertIO(InvitationTable.queuedCount(c, to), 2)
        _ <- assertIO(InvitationTable.pending(c, players(20), to, InvitationSubject.Acquaint, start), None)
        _ <- assertIO(InvitationTable.close(c, players.head, to, InvitationSubject.Acquaint, false), 1)
        admitted <- InvitationTable.admit(c, to, 20, start.plusSeconds(1190))
        _ = assertEquals(admitted, List(Invitation(players(20), to, InvitationSubject.Acquaint,
          Some(start.plusSeconds(1190)))))
        _ <- assertIO(MissedRequestTable.archiveExpired(c, to, start.plusSeconds(600)), 19)
        _ <- assertIO(MissedRequestTable.archiveExpired(c, to, start.plusSeconds(600)), 0)
        last <- InvitationTable.admit(c, to, 20, start.plusSeconds(1200))
        _ = assertEquals(last.map(_.from), List(players.last))
        current <- InvitationTable.active(c, to, start.plusSeconds(600))
        _ = assertEquals(current.flatMap(_.expiresAt), List(start.plusSeconds(1190), start.plusSeconds(1200)))
        missed <- MissedRequestTable.forMember(c, to, start)
        _ = assertEquals(missed.map(_._1.from), players.slice(1, 20).reverse)
        _ = assert(missed.forall(_._2 == start.plusSeconds(600)))
        _ <- assertIO(MissedRequestTable.dismiss(c, to, players(1), InvitationSubject.Acquaint), 1)
        _ <- assertIO(MissedRequestTable.dismiss(c, to, players(1), InvitationSubject.Acquaint), 0)
        _ <- assertIO(MissedRequestTable.clearOld(c, start.plusSeconds(599)), 0)
        _ <- assertIO(MissedRequestTable.clearOld(c, start.plusSeconds(600)), 18)
      yield ()
    }
  }

  test("两格请求箱不泄露排队项，释放名额时才开始计时，屏蔽清除双向关联") {
    val env = fixture()
    given Transactions = env.tx
    given RealtimeRuntime = env.realtime
    given KeyedLocks[ConversationId] = env.locks
    given WorldRuntime = env.world
    given SocialRuntime = env.social
    for
      receiver <- env.register("requests_receiver").map(_.actor)
      id = receiver.account.id
      senders <- write { c =>
        for
          people <- List("requests_a", "requests_b", "requests_c").traverse(account(c, _))
          _ <- AccountTable.lockAll(c, people.toSet + id)
          now <- IO.realTimeInstant.map(Timestamp.fromInstant)
          offered <- people.traverse(person => InvitationFlow.offer(c,
            Invitation(person, id, InvitationSubject.Acquaint, None), now, env.world.gameRules))
          _ = assertEquals(offered.map(_._2.expiresAt.isDefined), List(true, true, false))
        yield people
      }
      inbox <- run(GetRequestsMessage(receiver))
      _ = assertEquals(inbox.pending.map(_.from), senders.take(2))
      _ = assertEquals(inbox.queued, 1)
      _ <- assertIO(env.tx.run(RespondFriendMessage(receiver, senders.last, InvitationSubject.Acquaint, true)),
        Left(CommandError.NotFound("invitation")))
      before <- run(GetRelationsMessage(senders.last))
      _ = assertEquals(before.outgoing.size, 0)
      _ <- run(BlockMessage(receiver, senders.head))
      updated <- run(GetRelationsMessage(id))
      _ = assertEquals(updated.blocked, List(senders.head))
      _ = assertEquals(updated.incoming.map(_.from), senders.tail)
      _ = assert(updated.incoming.forall(_.expiresAt.isDefined))
      _ <- assertIO(run(GetRequestsMessage(receiver)).map(_.queued), 0)
      _ <- assertIO(env.tx.run(GetRequestsMessage(receiver.copy(via = ActorKind.Agent))),
        Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    yield ()
  }

  test("自然过期后只读，复用原会话，删除后双方失去访问权") {
    val env = fixture()
    given WorldRuntime = env.world
    given Transactions = env.tx
    given RealtimeRuntime = env.realtime
    val expired = success(Timestamp.parse("2025-02-12T00:00:00Z"))
    val id = fresh[ConversationId]
    for
      a <- env.register("expiry_a").map(_.actor)
      b <- env.register("expiry_b").map(_.actor)
      x = a.account.id
      y = b.account.id
      _ <- write { c =>
        for
          _ <- ConversationTable.create(c, id, ConversationCategory.Direct, expired.plusSeconds(-3600))
          _ <- FriendshipTable.befriend(c, x, y, id, expired.plusSeconds(-3600), expired)
          _ <- assertIO(FriendshipTable.allowed(c, x, id, AccessMode.Write, expired.plusMillis(-1)), true)
          _ <- assertIO(FriendshipTable.allowed(c, x, id, AccessMode.Write, expired), false)
          _ <- assertIO(FriendshipTable.allowed(c, y, id, AccessMode.Read, expired), true)
          _ <- assertIO(FriendshipRules.mayAcquaint(c, y, x, expired), Right(Some(id)))
        yield ()
      }
      _ <- assertIO(run(ListReadableConversationsMessage(x)), List(id -> ConversationKind.Direct))
      _ <- assertIO(run(GetRelationsMessage(y)).map(_.friends), Nil)
      _ <- assertIO(run(CheckConversationAccessMessage(a, id, AccessMode.Read)), ConversationKind.Direct)
      _ <- assertIO(env.tx.run(CheckConversationAccessMessage(a, id, AccessMode.Write)),
        Left(CommandError.Forbidden(ForbiddenReason.Conversation)))
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      _ <- write(c => FriendshipTable.befriend(c, y, x, id, now, now.plusSeconds(3600)))
      _ <- assertIO(run(CheckConversationAccessMessage(b, id, AccessMode.Write)), ConversationKind.Direct)
      _ <- run(RemoveFriendMessage(a, y))
      _ <- run(RemoveFriendMessage(a, y))
      _ <- assertIO(run(ListReadableConversationsMessage(y)), Nil)
      _ <- assertIO(env.tx.run(CheckConversationAccessMessage(b, id, AccessMode.Read)),
        Left(CommandError.Forbidden(ForbiddenReason.Conversation)))
    yield ()
  }

  test("回执键隔离用途，按最近一次真实搭话计数，业务拒绝后不留回执和开场白") {
    val env = fixture()
    given SocialRuntime = env.social
    val k = fresh[IdempotencyKey]
    val retry = fresh[IdempotencyKey]
    val at = success(Timestamp.parse("2026-02-18T20:00:00Z"))
    val scope = InviteScope.Acquaint
    for
      a <- env.register("receipt_sender").map(_.actor)
      x = a.account.id
      y <- write(c => account(c, "receipt_receiver"))
      payload = Invitation(x, y, InvitationSubject.Acquaint, None).asJson
      why = CommandError.Conflict(ConflictReason.NotEligible)
      rollback <- env.tx.run[Unit] { c =>
        val line = GreetingOpenings.prepare(a, success(MessageBody.parse("未提交")), k, at)
        for
          _ <- SocialInviteReceiptTable.lockKey(c, x, scope, k)
          _ <- SocialInviteReceiptTable.remember(c, x, scope, k, y.toString, payload, at, Some(y))
          _ <- GreetingOpenings.stage(c, 50000L, Some(line))
        yield Left(why)
      }
      _ = assertEquals(rollback, Left(why))
      _ <- env.social.openings.get.map(v => assert(!v.contains(50000L)))
      _ <- write { c =>
        for
          _ <- SocialInviteReceiptTable.lockKey(c, x, scope, k)
          _ <- assertIO(SocialInviteReceiptTable.find(c, x, scope, k, at), None)
          _ <- assertIO(SocialInviteReceiptTable.remember(c, x, scope, k, y.toString, payload, at, Some(y)), true)
          _ <- assertIO(SocialInviteReceiptTable.remember(c, x, scope, k, y.toString, payload, at, Some(y)), false)
          _ <- assertIO(SocialInviteReceiptTable.remember(c, x, scope, retry,
            y.toString, payload, at.plusSeconds(30), Some(y)), true)
          _ <- assertIO(SocialInviteReceiptTable.remember(c, x, InviteScope.AgentAct,
            k, "digest", Json.fromString("Succeeded"), at), true)
          _ <- assertIO(SocialInviteReceiptTable.greetedSinceHour(c, x, at.plusSeconds(3600)),
            Map(y -> at.plusSeconds(30)))
          _ <- assertIO(SocialInviteReceiptTable.greetedSinceHour(c, x, at.plusSeconds(3630)),
            Map.empty[AccountId, Timestamp])
          _ <- assertIO(SocialInviteReceiptTable.find(c, x, scope, k, at.plusSeconds(86400)), None)
          _ <- assertIO(SocialInviteReceiptTable.remember(c, x, scope, k, y.toString, payload,
            at.plusSeconds(86400)), true)
          _ <- SocialInviteReceiptTable.clearOld(c, at.plusSeconds(86400))
          _ <- assertIO(SocialInviteReceiptTable.find(c, x, InviteScope.AgentAct, k, at), None)
          _ <- assertIO(SocialInviteReceiptTable.find(c, x, scope, k, at.plusSeconds(86400)),
            Some(y.toString -> payload))
        yield ()
      }
    yield ()
  }

  test("两个升级请求竞争最后一个永久名额，失败和外层回滚都保留原申请") {
    val env = fixture()
    given Transactions = env.tx
    given WorldRuntime = env.world
    given SocialRuntime = env.social
    given RealtimeRuntime = env.realtime
    given KeyedLocks[ConversationId] = env.locks
    val flags = success(MessageBody.parse("讨论课题"))
    val limit = GameRules.friendLimit
    val full = CommandError.Conflict(ConflictReason.FriendLimit)
    val stopped = CommandError.Conflict(ConflictReason.StaleWorld)
    for
      receiver <- env.register("capacity_human").map(_.actor)
      id = receiver.account.id
      candidates <- write { c =>
        for
          people <- (1 to (limit + 1)).toList.traverse(n => account(c, s"capacity_$n"))
          _ <- AccountTable.lockAll(c, people.toSet + id)
          now <- IO.realTimeInstant.map(Timestamp.fromInstant)
          _ <- people.zipWithIndex.traverse_ { case (other, index) =>
            val chat = fresh[ConversationId]
            for
              _ <- ConversationTable.create(c, chat, ConversationCategory.Direct, now)
              _ <- FriendshipTable.befriend(c, id, other, chat, now, now.plusSeconds(3600))
              _ <-
                if index < limit - 1 then assertIO(FriendshipTable.promote(c, id, other, now), true)
                else
                  val senders = List(id, other, id, other, id, other)
                  for
                    _ <- senders.zipWithIndex.traverse_ { case (sender, n) =>
                      val via = if n == 5 then ActorKind.Agent else ActorKind.Human
                      val message = Message(chat, success(MessageSeq.parse(n.toLong + 1)),
                        Author.Player(sender, via), flags, Nil, now)
                      assertIO(MessageTable.insert(c, message, Some(fresh[IdempotencyKey])), true)
                    }
                    _ <- InvitationFlow.offer(c,
                      Invitation(other, id, InvitationSubject.Promote, None), now, env.world.gameRules)
                  yield ()
            yield ()
          }
        yield people.takeRight(2)
      }
      left = RespondFriendMessage(receiver, candidates.head, InvitationSubject.Promote, true)
      right = RespondFriendMessage(receiver, candidates.last, InvitationSubject.Promote, true)
      refused <- env.tx.run[Unit](c => left.plan(c).map(_.flatMap(_ => Left(stopped))))
      _ = assertEquals(refused, Left(stopped))
      before <- run(GetRelationsMessage(id))
      _ = assertEquals(before.incoming.size, 2)
      _ = assertEquals(before.friends.count(_.tier == FriendTier.Permanent), limit - 1)
      replies <- (env.tx.run(left), env.tx.run(right)).parTupled.timeout(30.seconds)
      _ = assertEquals(List(replies._1, replies._2).flatMap(_.left.toOption), List(full))
      after <- run(GetRelationsMessage(id))
      _ = assertEquals(after.incoming.size, 1)
      _ = assertEquals(after.friends.count(_.tier == FriendTier.Permanent), limit)
      _ = assertEquals(after.friends.flatMap(_.progress), List(PromoteProgress(3, 3, 3)))
    yield ()
  }
