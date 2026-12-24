package services.social

import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import scala.concurrent.duration.*
import services.chat.objects.{AccessMode, ConversationId, ConversationKind, MessageSeq}
import services.chat.tables.{ConversationTable, MessageTable}
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.social.api.*
import services.social.objects.*
import services.social.tables.*
import services.social.utils.CircleRules
import services.system.api.{APIMessage, ArtRuntime, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.{WorldFixture, WorldTestPlacement}
import services.world.api.*
import services.world.objects.*

final class CircleGroupSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 2.minutes

  private def value[E, A](result: Either[E, A]): A = result.fold(e => fail(e.toString), identity)
  private def key = IdempotencyKey.fromGenerated(UUID.randomUUID())
  private val name = value(ChannelName.parse("夜读"))
  private val rules = GameRules.default.copy(mpRegenPerSec = 0, mpMax = value(Mp.parse(160)))
  private val start = value(Timestamp.parse("2026-01-01T00:00:00Z"))
  private val outdoor = value(SceneId.parse("auditorium-outdoor"))
  private val zone = value(ZoneId.parse("auditorium"))
  private val fixture = ResourceSuiteLocalFixture("circle world", WorldFixture.resource(rules))
  override def munitFixtures = List(fixture)

  private type Pilot = (Actor, PilotLeaseId)
  private def scenario(run: (WorldRuntime, RealtimeRuntime, Transactions,
      KeyedLocks[ConversationId], ArtRuntime) ?=> IO[Unit]): IO[Unit] =
    val f = fixture()
    run(using f.world, f.realtime, f.tx, f.locks, f.art).timeout(75.seconds)

  private def call[A](message: APIMessage[Either[CommandError, A]])(using tx: Transactions): IO[A] =
    tx.run(message).map(result => value(result))

  private def table[A](read: Connection => IO[A])(using Transactions): IO[A] =
    call(new APIMessage[Either[CommandError, A]]:
      override def plan(connection: Connection): IO[Either[CommandError, A]] = read(connection).map(Right(_))
    )

  private def get(id: CircleId)(using Transactions): IO[Circle] =
    table(c => CircleTable.get(c, id)).map(_.getOrElse(fail("Missing circle")))

  private def enter(p: Pilot)(using Transactions, WorldRuntime, RealtimeRuntime): IO[Unit] =
    for
      atlas <- call(GetAtlasMessage(p._1))
      _ <- call(EnterWorldMessage(p._1, EnterWorldRequest(zone, atlas.revision), Some(p._2)))
    yield ()

  private def warp(p: Pilot, to: Tile)(using Transactions, WorldRuntime, RealtimeRuntime): IO[Unit] =
    for
      sight <- call(GetWorldSightMessage(p._1.account.id))
      moved <- call(TeleportMessage(p._1, sight.revision, to, p._2))
    yield assertEquals(moved.avatar.location.tile, to)

  private def tail(circle: Circle, expected: Long)(using Transactions): IO[Unit] =
    table(c => MessageTable.tail(c, circle.conversation)).map(n => assertEquals(n, value(MessageSeq.parse(expected))))

  test("同场景按半径加入，接纳有截止时间，固定后不因人数减少降级") {
    val center = Location(outdoor, Tile(5, 5))
    val edge = center.copy(tile = Tile(9, 5))
    val hall = center.copy(scene = value(SceneId.parse("auditorium-hall")))
    assert(CircleRules.inside(center, Some(edge), rules))
    assert(!CircleRules.inside(center, Some(hall), rules))
    assert(!CircleRules.inside(center, Some(center.copy(tile = Tile(8, 8))), rules))
    assertEquals(CircleRules.inRange(center, None, rules), Left(CommandError.Conflict(ConflictReason.NotInWorld)))
    assertEquals(CircleRules.inRange(center, Some(hall), rules), Left(CommandError.OutOfRange(4)))
    val proposed = CirclePhase.Proposed(start.plusSeconds(60))
    assert(CircleRules.active(proposed, start.plusSeconds(59)))
    assert(!CircleRules.active(proposed, start.plusSeconds(60)))
    assertEquals(CircleRules.afterJoin(proposed, 2, rules), proposed)
    assertEquals(CircleRules.afterJoin(proposed, 3, rules), CirclePhase.Settled)
    assertEquals(CircleRules.afterJoin(CirclePhase.Settled, 1, rules), CirclePhase.Settled)
    assertEquals(CircleRules.afterJoin(CirclePhase.Dissolved, 3, rules), CirclePhase.Dissolved)
    assert(!CircleRules.silent(start, start.plusSeconds(72 * 3600 - 1), rules))
    assert(CircleRules.silent(start, start.plusSeconds(72 * 3600), rules))
  }

  test("重放一次建圈只扣 50 MP，无自动邀请，到场自愿加入，第三人固定，主动退出失去历史和管理权") {
    scenario {
      val f = fixture()
      val tx = f.tx
      (f.pilot("circleowner"), f.pilot("circlefriend"), f.pilot("circlethird")).tupled.use {
        case (owner, friend, third) =>
          val alice = owner._1
          val bob = friend._1
          val cara = third._1
          val ids = List(alice, bob, cara).map(_.account.id)
          val create = CreateCircleMessage(alice, name, key)
          for
            _ <- List(owner, friend, third).traverse_(enter)
            center <- WorldTestPlacement.cluster(f.world, ids)
            before <- call(GetWorldSightMessage(alice.account.id))
            _ = assertEquals(before.self.mp, value(Mp.parse(140)))
            created <- List.fill(2)(call(create)).parSequence
            first = created.head
            _ = assertEquals(created.distinct, List(first))
            _ = assertEquals(first.center, center)
            _ = assertEquals(first.members, List(alice.account.id))
            _ = assertEquals(CircleRules.landmark(first), Some(CircleLandmark.AnchorOnly(center)))
            after <- call(GetWorldSightMessage(alice.account.id))
            _ = assertEquals(after.self.mp, value(Mp.parse(90)))
            _ <- tail(first, 1)
            _ <- warp(friend, center.tile.copy(x = center.tile.x + 6))
            requests <- call(GetRequestsMessage(bob))
            _ = assert(requests.pending.isEmpty && requests.queued == 0)
            remote <- tx.run(JoinCircleMessage(bob, first.id))
            _ = assertEquals(remote.left.toOption, Some(CommandError.OutOfRange(4)))
            denied <- tx.run(CheckConversationAccessMessage(bob, first.conversation, AccessMode.Read))
            _ = assert(denied.isLeft)
            _ <- call(SweepCircleMessage(first.id))
            _ <- warp(friend, center.tile.copy(x = center.tile.x + 4))
            _ <- List.fill(2)(call(SweepCircleMessage(first.id))).parSequence
            unchanged <- get(first.id)
            _ = assertEquals(unchanged, first)
            second <- call(JoinCircleMessage(bob, first.id))
            _ = assertEquals(second.members.toSet, ids.take(2).toSet)
            _ = assertEquals(second.phase, first.phase)
            _ <- tail(first, 2)
            kind <- call(CheckConversationAccessMessage(bob, first.conversation, AccessMode.Write))
            _ = assertEquals(kind, ConversationKind.InCircle(first.id))
            settled <- call(JoinCircleMessage(cara, first.id))
            _ = assertEquals(settled.phase, CirclePhase.Settled)
            history <- call(services.chat.api.GetHistoryMessage(cara, first.conversation, None, 20))
            _ = assertEquals(history.size, 4)
            _ <- tail(first, 4)
            _ <- warp(owner, center.tile.copy(y = center.tile.y + 6))
            changed <- call(RenameCircleMessage(alice, first.id, value(ChannelName.parse("晚读"))))
            _ = assertEquals(changed.conversation, first.conversation)
            _ = assertEquals(CircleRules.landmark(settled), Some(CircleLandmark.Seekable(center)))
            _ <- call(LeaveCircleMessage(alice, first.id))
            deniedName <- tx.run(RenameCircleMessage(alice, first.id, name))
            deniedGroup <- tx.run(SaveAsGroupMessage(alice, first.id, name))
            _ = assert(List(deniedName.left.toOption, deniedGroup.left.toOption)
              .forall(_.contains(CommandError.Forbidden(ForbiddenReason.NotCreator))))
            noRead <- tx.run(CheckConversationAccessMessage(alice, first.conversation, AccessMode.Read))
            _ = assert(noRead.isLeft)
            _ <- tail(first, 6)
            two <- get(first.id)
            _ = assertEquals(two.phase, CirclePhase.Settled)
            _ <- call(LeaveCircleMessage(bob, first.id))
            one <- get(first.id)
            _ = assertEquals(one.phase, CirclePhase.Settled)
            _ <- call(LeaveCircleMessage(cara, first.id))
            _ <- tail(first, 9)
            archived <- call(create)
            _ = assertEquals(archived.phase, CirclePhase.Dissolved)
            _ = assertEquals(CircleRules.landmark(archived), None)
            _ = assertEquals(archived.id, first.id)
            nearby <- call(GetNearbyCirclesMessage(cara.account.id))
            _ = assert(!nearby.exists(_.id == first.id))
            _ <- agentJoin(f, third, owner, friend)
            _ <- joinAndRollback(f, owner, friend, third)
          yield ()
      }
    }
  }

  private def agentJoin(f: WorldFixture, owner: Pilot, peer: Pilot, visitor: Pilot)(
      using WorldRuntime, RealtimeRuntime, Transactions, KeyedLocks[ConversationId]
  ): IO[Unit] =
    val tx = f.tx
    val me = visitor._1.account.id
    val ids = List(owner, peer, visitor).map(_._1.account.id)
    val agent = visitor._1.copy(via = ActorKind.Agent)
    for
      center <- WorldTestPlacement.cluster(f.world, ids)
      created <- call(CreateCircleMessage(owner._1, name, key))
      _ <- call(JoinCircleMessage(peer._1, created.id))
      _ <- warp(visitor, center.tile.copy(x = center.tile.x + 6))
      _ <- call(MarkAgentSeenMessage(me))
      view <- call(GetWorldSightMessage(me))
      gate <- call(SetDelegationMessage(visitor._1, DelegationRequest(ControlChoice.Agent, view.revision)))
      _ = assert(gate.blockers.isEmpty)
      action = JoinCircleMessage(agent, created.id)
      before <- call(GetWorldSightMessage(me))
      distant <- tx.run(action)
      _ = assertEquals(distant.left.toOption, Some(CommandError.OutOfRange(4)))
      _ <- call(SweepCircleMessage(created.id))
      unchanged <- call(GetWorldSightMessage(me))
      _ = assertEquals(unchanged.mode, before.mode)
      _ = assertEquals(unchanged.revision, before.revision)
      _ <- WorldTestPlacement.cluster(f.world, ids)
      _ <- call(SweepCircleMessage(created.id))
      waiting <- get(created.id)
      _ = assert(!waiting.members.contains(me))
      arrived <- call(GetWorldSightMessage(me))
      joined <- call(action)
      _ = assertEquals(joined.phase, CirclePhase.Settled)
      _ <- call(SweepCircleMessage(created.id))
      newer <- call(GetWorldSightMessage(me))
      _ = assertEquals(newer.mode, arrived.mode)
      _ <- call(SetBodyMessage(me, BodyState.Stay(created.id), newer.revision))
      _ <- call(LeaveCircleMessage(agent, created.id))
      stopped <- call(GetWorldSightMessage(me))
      _ = assertEquals(stopped.mode, BodyMode.Idle)
      still <- call(GetWorldSightMessage(me))
      _ = assertEquals(still.revision, stopped.revision)
      _ <- call(SetDelegationMessage(visitor._1, DelegationRequest(ControlChoice.Human, still.revision)))
      _ <- call(LeaveCircleMessage(peer._1, created.id))
      _ <- call(LeaveCircleMessage(owner._1, created.id))
      _ <- deadlineRace(f, owner, peer)
    yield ()

  private def deadlineRace(f: WorldFixture, owner: Pilot, peer: Pilot)(
      using WorldRuntime, RealtimeRuntime, Transactions, KeyedLocks[ConversationId]
  ): IO[Unit] =
    val tx = f.tx
    for
      source <- call(CreateCircleMessage(owner._1, name, key))
      _ <- table(c => CircleTable.setPhase(c, source.id, CirclePhase.Proposed(start)))
      before = JoinCircleMessage(peer._1, source.id)
      both <- (tx.run(before), call(SweepCircleMessage(source.id))).parTupled.timeout(15.seconds)
      current <- get(source.id)
      _ = assertEquals(both._1.left.toOption, Some(CommandError.Conflict(ConflictReason.CircleDissolved)))
      _ = assertEquals(current.phase, CirclePhase.Dissolved)
      _ <- tail(source, 2)
      kind <- call(CheckConversationAccessMessage(owner._1, source.conversation, AccessMode.Read))
      _ = assertEquals(kind, ConversationKind.InCircle(source.id))
      write <- tx.run(CheckConversationAccessMessage(owner._1, source.conversation, AccessMode.Write))
    yield assertEquals(write.left.toOption, Some(CommandError.Conflict(ConflictReason.CircleDissolved)))

  private def joinAndRollback(f: WorldFixture, owner: Pilot, friend: Pilot, peer: Pilot)(
      using WorldRuntime, RealtimeRuntime, Transactions, KeyedLocks[ConversationId]
  ): IO[Unit] =
    val tx = f.tx
    val creator = owner._1.account.id
    val ids = List(owner, friend, peer).map(_._1.account.id)
    val ticket = key
    val request = CreateCircleMessage(owner._1, name, ticket)
    val rollback: CommandError = CommandError.Conflict(ConflictReason.StaleWorld)
    val cancel = new APIMessage[Either[CommandError, Circle]]:
      override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
        request.plan(connection).map(_.flatMap(_ => Left(rollback)))
    for
      _ <- WorldTestPlacement.cluster(f.world, ids)
      before <- call(GetWorldSightMessage(creator))
      canceled <- tx.run(cancel)
      _ = assertEquals(canceled.left.toOption, Some(rollback))
      none <- table(c => CircleTable.byKey(c, creator, ticket))
      _ = assert(none.isEmpty)
      after <- call(GetWorldSightMessage(creator))
      _ = assertEquals(after.self.mp, before.self.mp)
      source <- call(request)
      joined <- List(friend, peer).parTraverse(p => call(JoinCircleMessage(p._1, source.id)))
      _ = assertEquals(joined.map(_.members.size).sorted, List(2, 3))
      updated <- get(source.id)
      _ = assertEquals(updated.members.toSet, ids.toSet)
      _ = assertEquals(updated.phase, CirclePhase.Settled)
      again <- tx.run(JoinCircleMessage(friend._1, source.id))
      _ = assertEquals(again.left.toOption, Some(CommandError.Conflict(ConflictReason.AlreadyMember)))
      _ <- tail(source, 4)
      remaining <- call(GetWorldSightMessage(creator))
      denied <- tx.run(CreateCircleMessage(owner._1, name, key))
      _ = assertEquals(denied.left.toOption, Some(CommandError.NotEnoughMp(rules.circleCreateCost, remaining.self.mp)))
      afterFailure <- call(GetWorldSightMessage(creator))
      _ = assertEquals(afterFailure.self.mp, remaining.self.mp)
    yield ()

  test("消散保留历史和幂等结果，建圈额度窗口排除左端点") {
    scenario {
      val f = fixture()
      for
        session <- f.register("circleclock")
        creator = session.actor.account.id
        circle = Circle(CircleId.fromGenerated(UUID.randomUUID()), ConversationId.fromGenerated(UUID.randomUUID()),
          creator, Location(outdoor, Tile(20, 20)), name, CirclePhase.Proposed(start.plusSeconds(60)), List(creator))
        requestKey = key
        _ <- table { c =>
          for
            _ <- ConversationTable.create(c, circle.conversation, ConversationKind.InCircle(circle.id), start)
            _ <- CircleTable.create(c, circle, requestKey, ActorKind.Agent, start)
            _ <- CircleMemberTable.addMember(c, circle.id, creator, start)
          yield ()
        }
        _ <- table(c => CircleTable.setPhase(c, circle.id, CirclePhase.Dissolved))
        good <- table(c => CircleTable.agentCreationsSinceHour(c, creator, start.plusMillis(3599999)))
        expired <- table(c => CircleTable.agentCreationsSinceHour(c, creator, start.plusSeconds(3600)))
        _ = assertEquals(good, List(start))
        _ = assert(expired.isEmpty)
        readable <- table(c => CircleTable.readable(c, creator))
        _ = assertEquals(readable, List((circle.conversation, ConversationKind.InCircle(circle.id))))
        current <- table(c => CircleTable.forMember(c, creator))
        _ = assert(current.isEmpty)
        byKey <- table(c => CircleTable.byKey(c, creator, requestKey))
      yield assertEquals(byKey, Some(circle.copy(phase = CirclePhase.Dissolved)))
    }
  }
