package services.social

import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import scala.concurrent.duration.*
import services.chat.objects.{AccessMode, ConversationCategory, ConversationId, ConversationKind, MessageSeq}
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
  private val rules = GameRules.default.copy(mpRegenPerSec = 0, mpMax = value(Mp.parse(120)))
  private val start = value(Timestamp.parse("2026-01-01T00:00:00Z"))
  private val outdoor = value(SceneId.parse("auditorium-outdoor"))
  private val zone = value(ZoneId.parse("auditorium"))
  private val fixture = ResourceSuiteLocalFixture("circle world", WorldFixture.resource(rules))
  override def munitFixtures = List(fixture)

  private type Pilot = (Actor, PilotLeaseId)
  private def scenario(run: (WorldRuntime, RealtimeRuntime, Transactions, SocialRuntime,
      KeyedLocks[ConversationId], ArtRuntime) ?=> IO[Unit]): IO[Unit] =
    val f = fixture()
    run(using f.world, f.realtime, f.tx, f.social, f.locks, f.art).timeout(75.seconds)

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

  test("按完成格判定在场，凝固、散场、空圈与静默都按精确边界结算") {
    val center = Location(outdoor, Tile(5, 5))
    val edge = center.copy(tile = Tile(9, 5))
    val hall = center.copy(scene = value(SceneId.parse("auditorium-hall")))
    assert(CircleRules.inside(center, Some(edge), rules))
    assert(!CircleRules.inside(center, Some(hall), rules))
    assert(!CircleRules.inside(center, Some(center.copy(tile = Tile(8, 8))), rules))
    assertEquals(CircleRules.inRange(center, None, rules), Left(CommandError.Conflict(ConflictReason.NotInWorld)))
    assertEquals(CircleRules.inRange(center, Some(hall), rules), Left(CommandError.OutOfRange(4)))
    val proposed = CirclePhase.Proposed(start.plusSeconds(60))
    val forming = CirclePhase.Forming(start.plusSeconds(90))
    val settled = CirclePhase.Settled(Openness.Closed)
    val gone = CirclePhase.Dissolved
    def step(phase: CirclePhase, at: Long, n: Int, since: Long, last: Long = 0): CirclePhase =
      CircleRules.advance(phase, n, start.plusSeconds(at), Some(start.plusSeconds(since)),
        Some(start.plusSeconds(since)), start.plusSeconds(last), rules)
    assertEquals(step(proposed, 59, 1, 0), proposed)
    assertEquals(step(proposed, 60, 1, 0), gone)
    assertEquals(step(forming, 30, 2, 0), forming)
    assertEquals(step(forming, 60, 1, 31), forming)
    assertEquals(step(forming, 61, 1, 31), gone)
    assertEquals(step(forming, 90, 2, 0), gone)
    assertEquals(step(forming, 90, 3, 0), settled)
    assertEquals(step(settled, 2000, 0, 200, 1000), settled)
    assertEquals(step(settled, 2800, 0, 200, 1000), gone)
    assertEquals(step(settled, 2800, 1, 200, 1000), settled)
    assertEquals(step(settled, 72 * 3600, 1, 0), gone)
    assertEquals(step(gone, 72 * 3600, 3, 0), gone)
  }

  test("并发重放只扣一次，圈外同意等待到场，首位实到开始计时，退圈撤销历史和管理权") {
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
            _ = assertEquals(before.self.mp, value(Mp.parse(100)))
            created <- List.fill(2)(call(create)).parSequence
            first = created.head
            _ = assertEquals(created.distinct, List(first))
            _ = assertEquals(first.center, center)
            _ = assertEquals(first.members, List(alice.account.id))
            _ = assertEquals(CircleRules.landmark(first), Some(CircleLandmark.AnchorOnly(center)))
            after <- call(GetWorldSightMessage(alice.account.id))
            _ = assertEquals(after.self.mp, value(Mp.parse(85)))
            _ <- tail(first, 1)
            _ <- warp(friend, center.tile.copy(x = center.tile.x + 6))
            waiting <- call(RespondCircleMessage(bob, first.id, true))
            _ = assertEquals(waiting, first)
            records <- table(c => CircleArrivalTable.forCircle(c, first.id))
            _ = assertEquals(records, List(PendingArrival(bob.account.id, alice.account.id, ActorKind.Human)))
            denied <- tx.run(CheckConversationAccessMessage(bob, first.conversation, AccessMode.Read))
            _ = assert(denied.isLeft)
            none <- call(SweepCircleMessage(first.id))
            _ = assert(none.isEmpty)
            _ <- warp(friend, center.tile.copy(x = center.tile.x + 4))
            _ <- List.fill(2)(call(SweepCircleMessage(first.id))).parSequence
            forming <- get(first.id)
            _ = assertEquals(forming.members.toSet, ids.take(2).toSet)
            _ = assert(forming.phase match
              case CirclePhase.Forming(_) => true
              case _ => false)
            _ <- tail(first, 2)
            kind <- call(CheckConversationAccessMessage(bob, first.conversation, AccessMode.Write))
            _ = assertEquals(kind, ConversationKind.InCircle(first.id))
            thirdJoined <- call(RespondCircleMessage(cara, first.id, true))
            _ = assertEquals(thirdJoined.phase, forming.phase)
            _ <- table(c => CircleTable.setPhase(c, first.id, CirclePhase.Forming(start)))
            _ <- List.fill(2)(call(SweepCircleMessage(first.id))).parSequence
            settled <- get(first.id)
            _ = assertEquals(settled.phase, CirclePhase.Settled(Openness.Closed))
            _ <- tail(first, 4)
            _ <- warp(owner, center.tile.copy(y = center.tile.y + 6))
            changed <- call(RenameCircleMessage(alice, first.id, value(ChannelName.parse("晚读"))))
            _ = assertEquals(changed.conversation, first.conversation)
            opened <- call(SetOpennessMessage(alice, first.id, Openness.Open))
            _ = assertEquals(CircleRules.landmark(opened), Some(CircleLandmark.Seekable(center)))
            _ <- call(LeaveCircleMessage(alice, first.id))
            deniedName <- tx.run(RenameCircleMessage(alice, first.id, name))
            deniedOpen <- tx.run(SetOpennessMessage(alice, first.id, Openness.Closed))
            deniedGroup <- tx.run(SaveAsGroupMessage(alice, first.id, name))
            _ = assert(List(deniedName.left.toOption, deniedOpen.left.toOption, deniedGroup.left.toOption)
              .forall(_.contains(CommandError.Forbidden(ForbiddenReason.NotCreator))))
            noRead <- tx.run(CheckConversationAccessMessage(alice, first.conversation, AccessMode.Read))
            _ = assert(noRead.isLeft)
            _ <- tail(first, 7)
            _ <- call(LeaveCircleMessage(bob, first.id))
            _ <- call(LeaveCircleMessage(cara, first.id))
            _ <- tail(first, 10)
            archived <- call(create)
            _ = assertEquals(archived.phase, CirclePhase.Dissolved)
            _ = assertEquals(CircleRules.landmark(archived), None)
            _ = assertEquals(archived.id, first.id)
            nearby <- call(GetNearbyCirclesMessage(cara.account.id))
            _ = assert(!nearby.exists(_.id == first.id))
            _ <- guided(f, third, owner, friend)
            _ <- joinAndRollback(f, owner, friend, third)
          yield ()
      }
    }
  }

  private def guided(f: WorldFixture, owner: Pilot, peer: Pilot, visitor: Pilot)(
      using WorldRuntime, RealtimeRuntime, Transactions, SocialRuntime, KeyedLocks[ConversationId]
  ): IO[Unit] =
    val tx = f.tx
    val me = visitor._1.account.id
    val ids = List(owner, peer, visitor).map(_._1.account.id)
    val agent = visitor._1.copy(via = ActorKind.Agent)
    val ticket = key
    for
      center <- WorldTestPlacement.cluster(f.world, ids)
      created <- call(CreateCircleMessage(owner._1, name, key))
      _ <- call(RespondCircleMessage(peer._1, created.id, true))
      _ <- call(RespondCircleMessage(visitor._1, created.id, false))
      _ <- warp(visitor, center.tile.copy(x = center.tile.x + 6))
      offer = InviteCircleMessage(owner._1, created.id, me, ticket)
      invitation <- call(offer)
      _ <- call(MarkAgentSeenMessage(me))
      view <- call(GetWorldSightMessage(me))
      gate <- call(SetDelegationMessage(visitor._1, DelegationRequest(ControlChoice.Agent, view.revision)))
      _ = assert(gate.blockers.isEmpty)
      answer = RespondCircleMessage(agent, created.id, true)
      acknowledged <- call(answer)
      _ = assert(!acknowledged.members.contains(me))
      replay <- call(offer)
      _ = assertEquals(replay, invitation)
      pending <- tx.run(InviteCircleMessage(peer._1, created.id, me, key))
      _ = assertEquals(pending.left.toOption, Some(CommandError.Conflict(ConflictReason.InvitationPending)))
      record <- table(c => CircleArrivalTable.forCircle(c, created.id))
      _ = assertEquals(record, List(PendingArrival(me, owner._1.account.id, ActorKind.Agent)))
      approaching <- call(SweepCircleMessage(created.id))
      _ = assertEquals(approaching, List(CircleGuidance.Approaching(me)))
      marching <- call(GetWorldSightMessage(me))
      _ = assert(marching.mode match
        case BodyMode.GoTo(_) => true
        case _ => false)
      _ <- call(GuideCircleAgentMessage(created.id, CircleGuidance.Approaching(me)))
      unchanged <- call(GetWorldSightMessage(me))
      _ = assertEquals(unchanged.revision, marching.revision)
      _ <- WorldTestPlacement.cluster(f.world, ids)
      race <- (tx.run(answer), call(SweepCircleMessage(created.id))).parTupled.timeout(15.seconds)
      _ = assertEquals(race._1.left.toOption, Some(CommandError.NotFound("invitation")))
      _ = assertEquals(race._2, List(CircleGuidance.Joined(me)))
      _ <- call(GuideCircleAgentMessage(created.id, CircleGuidance.Joined(me)))
      stayed <- call(GetWorldSightMessage(me))
      _ = assertEquals(stayed.mode, BodyMode.Stay(created.id))
      _ <- tail(created, 3)
      explicit = center.tile.copy(y = center.tile.y + 2)
      _ <- call(SetBodyMessage(me, BodyState.GoTo(explicit), stayed.revision))
      _ <- call(GuideCircleAgentMessage(created.id, CircleGuidance.Joined(me)))
      newer <- call(GetWorldSightMessage(me))
      _ = assertEquals(newer.mode, BodyMode.GoTo(explicit))
      _ <- call(SetBodyMessage(me, BodyState.Stay(created.id), newer.revision))
      _ <- call(LeaveCircleMessage(agent, created.id))
      stopped <- call(GetWorldSightMessage(me))
      _ = assertEquals(stopped.mode, BodyMode.Idle)
      _ <- call(GuideCircleAgentMessage(created.id, CircleGuidance.Joined(me)))
      still <- call(GetWorldSightMessage(me))
      _ = assertEquals(still.revision, stopped.revision)
      _ <- call(SetDelegationMessage(visitor._1, DelegationRequest(ControlChoice.Human, still.revision)))
      _ <- call(LeaveCircleMessage(peer._1, created.id))
      _ <- call(LeaveCircleMessage(owner._1, created.id))
      _ <- deadlineRace(f, owner, peer, visitor)
    yield ()

  private def deadlineRace(f: WorldFixture, owner: Pilot, peer: Pilot, visitor: Pilot)(
      using WorldRuntime, RealtimeRuntime, Transactions, SocialRuntime, KeyedLocks[ConversationId]
  ): IO[Unit] =
    val tx = f.tx
    for
      source <- call(CreateCircleMessage(owner._1, name, key))
      _ <- table(c => CircleTable.setPhase(c, source.id, CirclePhase.Proposed(start)))
      before = RespondCircleMessage(peer._1, source.id, true)
      both <- (tx.run(before), call(SweepCircleMessage(source.id))).parTupled.timeout(15.seconds)
      current <- get(source.id)
      _ = both._1 match
        case Right(accepted) =>
          assertEquals(accepted, current)
          assertEquals(current.members.size, 2)
          assert(current.phase match
            case CirclePhase.Forming(_) => true
            case _ => false)
        case Left(error) =>
          assertEquals(error, CommandError.NotFound("invitation"))
          assertEquals(current.phase, CirclePhase.Dissolved)
      _ <- tail(source, 2)
      _ <- if current.phase != CirclePhase.Dissolved then
        table(c => CircleTable.setPhase(c, source.id, CirclePhase.Forming(start)))
      else IO.unit
      _ <- List.fill(2)(call(SweepCircleMessage(source.id))).parSequence
      finalCircle <- get(source.id)
      _ = assertEquals(finalCircle.phase, CirclePhase.Dissolved)
      _ <- tail(source, if both._1.isRight then 3 else 2)
      missed <- table(c => MissedRequestTable.forMember(c, visitor._1.account.id, start))
      _ = assert(missed.exists(_._1.subject == InvitationSubject.ToCircle(source.id)))
      kind <- call(CheckConversationAccessMessage(owner._1, source.conversation, AccessMode.Read))
      _ = assertEquals(kind, ConversationKind.InCircle(source.id))
      write <- tx.run(CheckConversationAccessMessage(owner._1, source.conversation, AccessMode.Write))
    yield assertEquals(write.left.toOption, Some(CommandError.Conflict(ConflictReason.CircleDissolved)))

  private def joinAndRollback(f: WorldFixture, owner: Pilot, friend: Pilot, peer: Pilot)(
      using WorldRuntime, RealtimeRuntime, Transactions, SocialRuntime, KeyedLocks[ConversationId]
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
      _ <- table(c => CircleTable.setPhase(c, source.id, CirclePhase.Settled(Openness.Open)))
      joined <- List(friend, peer).parTraverse(p => call(JoinCircleMessage(p._1, source.id)))
      _ = assertEquals(joined.map(_.members.size).sorted, List(2, 3))
      updated <- get(source.id)
      _ = assertEquals(updated.members.toSet, ids.toSet)
      gone <- table(c => InvitationTable.forCircle(c, source.id))
      _ = assert(gone.isEmpty)
      again <- tx.run(JoinCircleMessage(friend._1, source.id))
      _ = assertEquals(again.left.toOption, Some(CommandError.Conflict(ConflictReason.AlreadyMember)))
      _ <- tail(source, 3)
    yield ()

  test("暂停恢复重放不重复加时，维护中产生的公告从重开时算起，额度窗口排除左端点") {
    scenario {
      val f = fixture()
      for
        session <- f.register("circleclock")
        creator = session.actor.account.id
        circle = Circle(CircleId.fromGenerated(UUID.randomUUID()), ConversationId.fromGenerated(UUID.randomUUID()),
          creator, Location(outdoor, Tile(20, 20)), name, CirclePhase.Proposed(start.plusSeconds(60)), List(creator))
        requestKey = key
        paused = start.plusSeconds(43)
        resumed = paused.plusSeconds(7200)
        _ <- table { c =>
          for
            _ <- ConversationTable.create(c, circle.conversation, ConversationCategory.Circle, start)
            _ <- CircleTable.create(c, circle, requestKey, ActorKind.Agent, start)
            _ <- CircleMemberTable.addMember(c, circle.id, creator, start)
            _ <- CircleTable.pause(c, circle.id, paused)
            _ <- CircleTable.pause(c, circle.id, paused.plusSeconds(20))
            _ <- CircleTable.resume(c, circle.id, resumed, paused.plusSeconds(100))
            _ <- CircleTable.resume(c, circle.id, resumed.plusSeconds(20), paused)
          yield ()
        }
        adjusted <- get(circle.id)
        _ = assertEquals(adjusted.phase, CirclePhase.Proposed(resumed.plusSeconds(17)))
        base <- table(c => CircleTable.idleSince(c, circle.id))
        _ = assertEquals(base, Some(resumed))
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
      yield assertEquals(byKey, Some(adjusted.copy(phase = CirclePhase.Dissolved)))
    }
  }
