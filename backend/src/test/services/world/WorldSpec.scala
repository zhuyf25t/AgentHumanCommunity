package services.world

import cats.effect.IO
import cats.syntax.all.*
import io.circe.parser.decode
import io.circe.syntax.*
import java.time.Instant
import scala.concurrent.duration.*
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.api.{AgentSeenMessage, RealtimeRuntime}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason, Timestamp}
import services.world.api.*
import services.world.objects.*
import services.world.utils.*

final class WorldSpec extends munit.CatsEffectSuite:
  override def munitIOTimeout: FiniteDuration = 120.seconds

  private def checked[A](result: Either[?, A]): A =
    result.fold(e => fail(e.toString), identity)

  private def run[A](message: APIMessage[Either[CommandError, A]])(using tx: Transactions): IO[A] =
    tx.run(message).map(result => checked(result))

  private val base = Timestamp.fromInstant(Instant.EPOCH)
  private val zone = checked(ZoneId.parse("auditorium"))
  private val scene = checked(SceneId.parse("auditorium-outdoor"))
  private val first = checked(decode[AccountId]("\"00000000-0000-0000-0000-000000000001\""))
  private val second = checked(decode[AccountId]("\"00000000-0000-0000-0000-000000000002\""))
  private val rev = checked(AvatarRevision.parse("a" * 32))
  private val rules = GameRules.default.copy(mpRegenPerSec = 0.0)

  private def walker(x: Int, due: Long, direction: Facing): OnlineAvatar =
    val start = Tile(x, 35)
    val step = Stride(start, TerrainGrid.next(start, direction), base.plusMillis(due),
      LandingClaim.Reserved, Some(checked(WalkSeq.parse(1))))
    val position = OccupantPosition.Standing(start)
    OnlineAvatar(AvatarState(scene, position, direction, rules.mpMax, base, MovementState(MovementPlan.Manual(step, Nil))), None)

  test("resource recovery preserves fractional intervals, caps, rollback and exact spending") {
    IO {
      val r = GameRules.default
      val ten = Mp.literal(10.0)
      val (twenty, at) = Vitals.regenMp(ten, base, base.plusMillis(2500), r)
      assertEquals(twenty, Mp.literal(20.0))
      assertEquals(Vitals.regenMp(twenty, at, base, r), (twenty, at))
      assertEquals(Vitals.spend(twenty, r.entryCost), Right(Mp.zero))
      assertEquals(Vitals.spend(ten, r.entryCost), Left(CommandError.NotEnoughMp(r.entryCost, ten)))
      val (partial, progress) = Vitals.regenHp(Hp.literal(75), base, base.plusSeconds(9), r)
      assertEquals((partial, progress), (Hp.literal(75), base))
      assertEquals(Vitals.regenHp(partial, progress, base.plusSeconds(10), r),
        (Hp.literal(76), base.plusSeconds(10)))
      assertEquals(Vitals.regenHp(partial, progress, base.plusSeconds(1000000000L), r)._1, r.hpMax)
      val rapid = r.copy(hpRegenPerMin = Hp.literal(70000))
      val read = Vitals.regenHp(Hp.zero, base, base.plusMillis(1), rapid)
      assertEquals(Vitals.regenHp(read._1, read._2, base.plusMillis(1), rapid), read)
      assertEquals(Vitals.teleportCost(Tile(0, 0), Tile(30, 40), r), Mp.literal(25.0))
      assertEquals(Vitals.teleportCost(Tile(Int.MinValue, 0), Tile(Int.MaxValue, 0), r), r.teleportMaxCost)
      val paid = Vitals.chargeWalk(r.mpMax, 1, r)
      assertEqualsDouble(Vitals.regenMp(paid, base.plusMillis(250), base.plusMillis(300), r)._1.toDouble, 99.7, 1e-8)
    }
  }

  test("zone counts, combined snapshots, value ranges and repel outcomes reject impossible states") {
    IO {
      val valid = ZoneCount(zone, "礼堂", 0, 2, true)
      val asText = valid.asJson.noSpaces
      assertEquals(decode[ZoneCount](asText), Right(valid))
      assert(decode[ZoneCount](asText.replace("\"online\":0", "\"online\":\"0\"")).isLeft)
      assert(decode[ZoneCount](asText.replace("\"capacity\":2", "\"capacity\":0")).isLeft)
      assert(ZoneCount.checked(valid.copy(online = 2)).isRight)
      assert(ZoneCount.checked(valid.copy(online = 3)).isLeft)
      assert(ZoneCount.checked(valid.copy(name = "   ")).isLeft)
      assert(AtlasSnapshot.checked(AtlasSnapshot(base, rev, Mp.zero, List(valid, valid))).isLeft)
      assert(WorldEvent.checked(WorldEvent.Repelled(first, first, Hp.zero)).isLeft)
      val avatar = AvatarProjection.publicView(first, walker(61, 250, Facing.E))
      assert(RepelResult.checked(RepelResult.InScene(avatar)).isLeft)
      assert(RepelResult.checked(RepelResult.InScene(avatar.copy(controller = Controller.Agent(Hp.zero)))).isLeft)
      assert(RepelResult.checked(RepelResult.ReturnedToAtlas(first)).isRight)
      assert(Mp.parse(Double.NaN).isLeft)
      assert(Mp.parse(Double.PositiveInfinity).isLeft)
      assert(WalkSeq.parse(0L).isLeft)
      assert(WalkSeq.parse(9007199254740992L).isLeft)
    }
  }

  test("one and many participant clocks respect expiry ordering, renewal and reserved positions") {
    WorldFixture.resource().use { fixture =>
      fixture.art.read.map { snapshot =>
        def initial(due: Long) = WorldState(Map(first -> walker(61, due, Facing.E)),
          Map(first -> rev), Map(first -> base.plusSeconds(20)), Map.empty, Map.empty)
        def elapsed(due: Long, now: Long): WorldState =
          WorldClock.prepare(initial(due), Set(first), Set.empty, snapshot, base.plusMillis(now), rules)
        val late = elapsed(19999, 20100)
        assertEquals(late.online(first).state.position.currentTile, Tile(62, 35))
        assertEquals(late.online(first).state.mp, Mp.literal(99.5))
        assertEquals(late.manualUntil(first), base.plusSeconds(20))
        assertEquals(elapsed(19999, 19999).manualUntil(first), base.plusMillis(39999))
        List(20000L, 20001L).foreach { due =>
          val stopped = elapsed(due, 20100).online(first).state
          assertEquals(stopped.position.currentTile, Tile(61, 35))
          assertEquals(stopped.movement.stride, None)
          assertEquals(stopped.mp, rules.mpMax)
        }
        val joint = initial(250).copy(online = Map(first -> walker(61, 250, Facing.E),
          second -> walker(64, 250, Facing.W)), revisions = Map(first -> rev, second -> rev))
        val (locked, _, _) = WorldClock.tick(joint, Map(first -> Set.empty), snapshot, base.plusMillis(300), rules)
        assertEquals(locked.online(first), joint.online(first))
        assertEquals(locked.online(second).state.position.currentTile, Tile(63, 35))
        val ids = Set(second, first)
        val moved = WorldClock.prepare(joint, ids, Set.empty, snapshot, base.plusMillis(300), rules)
        assertEquals(WorldClock.prepare(moved, ids, Set.empty, snapshot, base.plusMillis(300), rules), moved)
        assertEquals(moved.online.valuesIterator.flatMap(Occupancy.reserved).toSet.size, 2)
      }
    }
  }

  test("clock sends complete sight once, completes a body once and drops actions at timeout") {
    WorldFixture.resource().use { fixture =>
      fixture.art.read.map { snapshot =>
        val old = walker(61, 60000, Facing.E)
        val agent = AgentState(rules.hpMax, base, rev, body = BodyState.GoTo(Tile(61, 35)))
        val placed = old.copy(state = old.state.copy(movement = MovementState()), agent = Some(agent))
        val world = WorldState(Map(first -> placed), Map(first -> rev), Map.empty, Map(first -> base), Map.empty)
        val (idle, notices, _) = WorldClock.tick(world, Map.empty, snapshot, base, rules)
        assertEquals(idle.online(first).agent.map(_.body), Some(BodyState.Idle))
        assertEquals(notices, List(
          WorldNotice.Done(first, rev, BodyDoneReason.Arrived, base),
          WorldNotice.Sight(first, rev, Set.empty, base, rev)))
        assertEquals(WorldClock.tick(idle, Map.empty, snapshot, base.plusMillis(100), rules)._2, Nil)
        val timeout = world.copy(online = Map(first -> old.copy(agent = Some(agent))))
        val (waiting, events, refresh) = WorldClock.tick(timeout, Map.empty, snapshot, base.plusSeconds(60), rules)
        assertEquals(waiting.online(first).state.mp, rules.mpMax)
        assertEquals(waiting.online(first).state.position.currentTile, Tile(61, 35))
        assertEquals(events, Nil)
        assertEquals(refresh, Set(first))
      }
    }
  }

  test("rollback preserves the old position, balance, input and revision, and releases all claims") {
    WorldFixture.resource().use { f =>
      given WorldRuntime = f.world
      given RealtimeRuntime = f.realtime
      given Transactions = f.tx
      f.pilot("paycheck").use { (user, lease) =>
        val id = user.account.id
        val failure = CommandError.Invalid("test", "rollback")
        for
          _ <- run(SpendMpMessage(id, Mp.literal(1.0), SpendingScope.AtlasAllowed))
          atlas <- run(GetAtlasMessage(user))
          _ = assertEquals(atlas.mp, Mp.literal(99.0))
          gate <- run(EnterWorldMessage(user, EnterWorldRequest(zone, atlas.revision), Some(lease)))
          sight <- run(GetWorldSightMessage(id))
          _ = assertEquals(sight.self.mp, Mp.literal(79.0))
          before <- f.world.current.get
          result <- f.tx.run(new APIMessage[Either[CommandError, Unit]]:
            override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
              for
                ok <- SpendMpMessage(id, Mp.literal(8.0), SpendingScope.InSceneOnly).plan(connection)
                _ = checked(ok)
                draft <- GetSelfStatusMessage(id).plan(connection)
                _ = assertEquals(checked(draft).map(_.mp), Some(Mp.literal(71.0)))
                visible <- f.world.current.get
                _ = assertEquals(visible._1.online(id), before._1.online(id))
                _ = assert(visible._2.contains(id))
              yield Left(failure))
          _ = assertEquals(result, Left(failure))
          after <- f.world.current.get
          _ = assertEquals(before._1.online, after._1.online)
          _ = assertEquals(after._2, Map.empty[AccountId, Set[Location]])
          _ <- run(LeaveWorldMessage(user, LeaveWorldRequest(gate.presence.revision), Some(lease)))
          next <- run(GetAtlasMessage(user))
          _ = assertEquals(next.mp, Mp.literal(79.0))
          _ = assertNotEquals(next.revision, gate.presence.revision)
        yield ()
      }
    }
  }

  test("real Pilot and Agent share sight, four hits save a knockout and cooldown survives entry") {
    WorldFixture.resource(rules.copy(hpRegenPerMin = Hp.zero)).use { f =>
      given WorldRuntime = f.world
      given RealtimeRuntime = f.realtime
      given Transactions = f.tx
      f.pilot("defender").use { (human, lease) =>
        val id = human.account.id
        for
          peer <- f.register("explorer")
          target = peer.actor.account.id
          agent = peer.actor.copy(via = ActorKind.Agent)
          active <- run(AgentSeenMessage(target))
          delegated <- run(SetDelegationMessage(peer.actor, DelegationRequest(ControlChoice.Agent,
            active.presence.revision)))
          _ = assertEquals(delegated.blockers, Nil)
          agentGate <- run(EnterWorldMessage(agent, EnterWorldRequest(zone, delegated.presence.revision), None))
          atlas <- run(GetAtlasMessage(human))
          gate <- run(EnterWorldMessage(human, EnterWorldRequest(zone, atlas.revision), Some(lease)))
          _ <- WorldTestPlacement.cluster(f.world, List(id, target))
          sight <- run(GetWorldSightMessage(id))
          _ = assert(sight.nearby.exists(_.accountId == target))
          positions <- run(GetAvatarLocationsMessage(Set(id)))
          _ = assertEquals(positions, Map(id -> sight.self.avatar.location))
          pair <- run(GetAvatarLocationsMessage(Set(id, target)))
          _ = assertEquals(pair.keySet, Set(id, target))
          visible <- run(GetObserversMessage(pair(target)))
          _ = assert(visible.contains(id) && visible.contains(target))
          _ <- run(SetBodyMessage(target, BodyState.Follow(id, human.account.handle), agentGate.presence.revision))
          next <- run(GetWorldSightMessage(target))
          _ = assertEquals(next.mode, BodyMode.Follow(human.account.handle))
          stale <- f.tx.run(SetBodyMessage(target, BodyState.Idle, agentGate.presence.revision))
          _ = assertEquals(stale, Left(CommandError.Conflict(ConflictReason.StaleWorld)))
          hits <- List.fill(4)(RepelMessage(human, gate.presence.revision, target, lease)).traverse(message => run(message))
          _ = assertEquals(hits.collect { case RepelResult.InScene(a) => a.controller },
            List(75, 50, 25).map(n => Controller.Agent(checked(Hp.parse(n)))))
          _ = assertEquals(hits.last, RepelResult.ReturnedToAtlas(target))
          status <- run(GetSelfStatusMessage(id))
          _ = assertEquals(status.map(_.mp), Some(Mp.literal(40.0)))
          current <- run(GetAtlasMessage(agent))
          _ = assertEquals(current.mp, Mp.literal(80.0))
          _ <- run(EnterWorldMessage(agent, EnterWorldRequest(zone, current.revision), None))
          recovered <- run(GetWorldSightMessage(target))
          _ = assertEquals(recovered.self.avatar.controller, Controller.Agent(rules.hpMax))
          _ = assert(recovered.self.socialCooldownUntil.nonEmpty)
          blocked <- f.tx.run(CheckSocialMessage(target, Set(target)))
          _ = assert(blocked.left.exists {
            case CommandError.Cooldown(until) => recovered.self.socialCooldownUntil.contains(until)
            case _ => false
          })
        yield ()
      }
    }
  }

  test("manual input is acknowledged on cancellation and a replacement route invalidates old frames") {
    WorldFixture.resource(rules.copy(walkSpeedTilesPerSec = 0.01)).use { f =>
      given WorldRuntime = f.world
      given RealtimeRuntime = f.realtime
      given Transactions = f.tx
      f.pilot("navigator").use { (actor, lease) =>
        val id = actor.account.id
        def sequence(n: Int) = checked(WalkSeq.parse(n.toLong))
        for
          atlas <- run(GetAtlasMessage(actor))
          gate <- run(EnterWorldMessage(actor, EnterWorldRequest(zone, atlas.revision), Some(lease)))
          start <- WorldTestPlacement.cluster(f.world, List(id))
          revision = gate.presence.revision
          _ <- (1 to 5).toList.traverse_(n =>
            run(WalkMessage(id, revision, WalkInput(sequence(n), Facing.E))))
          inFlight <- run(GetWalkProgressMessage(id))
          _ = assertEquals(inFlight.resolvedThrough, None)
          _ <- run(WalkMessage(id, revision, WalkInput(sequence(6), Facing.E)))
          overflow <- run(GetWalkProgressMessage(id))
          _ = assertEquals(overflow.resolvedThrough, Some(sequence(6)))
          _ = assertEquals(overflow.self.avatar.location, start)
          _ <- run(WalkMessage(id, revision, WalkInput(sequence(7), Facing.E)))
          _ <- run(StopWalkMessage(id, revision, sequence(8)))
          stopped <- run(GetWalkProgressMessage(id))
          _ = assertEquals(stopped.resolvedThrough, Some(sequence(8)))
          _ = assertEquals(stopped.self.mp, Mp.literal(80.0))
          ticket <- run(MoveToMessage(actor, revision, Tile(start.tile.x + 3, start.tile.y), lease))
          _ = assertEquals(ticket.steps, 3)
          moving <- run(GetWalkProgressMessage(id))
          _ = assertNotEquals(moving.revision, revision)
          _ = assertEquals(moving.resolvedThrough, None)
          _ = assertEquals(moving.self.route.map(_.remaining), Some(3))
          rejected <- f.tx.run(StopWalkMessage(id, revision, sequence(9)))
          _ = assertEquals(rejected, Left(CommandError.Conflict(ConflictReason.StaleWorld)))
          bad <- f.tx.run(TeleportMessage(actor, moving.revision, Tile(50, 43), lease))
          _ = assert(bad.isLeft)
          unchanged <- run(GetWalkProgressMessage(id))
          _ = assertEquals(unchanged, moving)
          actual <- run(TeleportMessage(actor, moving.revision, Tile(start.tile.x + 3, start.tile.y + 4), lease))
          _ = assertEquals(actual.mp, Mp.literal(59.5))
          _ = assertEquals(actual.route, None)
          _ = assertEquals(actual.avatar.location.tile, Tile(start.tile.x + 3, start.tile.y + 4))
        yield ()
      }
    }
  }

  test("renewing temporary control preserves the revision and expired activity cannot resurrect an avatar") {
    WorldFixture.resource().use { f =>
      given WorldRuntime = f.world
      given RealtimeRuntime = f.realtime
      given Transactions = f.tx
      for
        user <- f.register("handoff")
        id = user.actor.account.id
        seen <- run(AgentSeenMessage(id))
        delegation <- run(SetDelegationMessage(user.actor, DelegationRequest(ControlChoice.Agent, seen.presence.revision)))
        agent = user.actor.copy(via = ActorKind.Agent)
        entered <- run(EnterWorldMessage(agent, EnterWorldRequest(zone, delegation.presence.revision), None))
        take <- run(SetDelegationMessage(user.actor, DelegationRequest(ControlChoice.Take20, entered.presence.revision)))
        _ = assertNotEquals(entered.presence.revision, take.presence.revision)
        _ = assertEquals(take.presence.delegation, ActorKind.Agent)
        _ = assertEquals(take.blockers, List(Blocker.HumanControl))
        held <- run(SetDelegationMessage(user.actor, DelegationRequest(ControlChoice.Take20, take.presence.revision)))
        _ = assertEquals(held.presence.revision, take.presence.revision)
        _ = assert(held.presence.manualUntil.nonEmpty)
        _ <- f.world.current.update { (state, claims) =>
          (state.copy(manualUntil = state.manualUntil.updated(id, base),
            lastSeen = state.lastSeen.updated(id, base)), claims)
        }
        fresh <- run(AgentSeenMessage(id))
        _ = assertEquals(fresh.presence.scene, None)
        _ = assertEquals(fresh.presence.manualUntil, None)
        _ = assertNotEquals(fresh.presence.revision, held.presence.revision)
        _ = assertEquals(fresh.blockers, Nil)
        atlas <- run(GetAtlasMessage(agent))
        _ = assertEquals(atlas.mp, Mp.literal(80.0))
        _ = assert(atlas.zones.forall(_.online == 0))
      yield ()
    }
  }
