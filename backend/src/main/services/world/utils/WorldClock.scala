package services.world.utils

import scala.collection.mutable
import services.identity.objects.AccountId
import services.system.objects.{ArtSnapshot, Timestamp}
import services.world.objects.*

/** Pure simulation shared by request settlement and the 100 ms clock.
  * Events are processed at their scheduled instants. Control expires before a tie.
  */
private[world] object WorldClock:
  private[world] def open(snapshot: ArtSnapshot, scene: SceneId): Boolean =
    snapshot.campus.scenes.get(scene).exists(m => snapshot.status.get(m.zoneId).exists(_.isOpen))

  private[world] def active(
    state: WorldState, id: AccountId, now: Timestamp, rules: GameRules
  ): Boolean =
    state.lastSeen.get(id).exists(seen => now.isBefore(seen.plusSeconds(rules.agentTimeoutSec.toLong)))

  private[world] def prepare(
    start: WorldState, accounts: Set[AccountId], pending: Set[Location],
    snapshot: ArtSnapshot, now: Timestamp, rules: GameRules
  ): WorldState =
    val ids = accounts.intersect(start.online.keySet)
    var state = start
    val agenda = mutable.PriorityQueue.empty[(Timestamp, Int, AccountId)](
      summon[Ordering[(Timestamp, Int, AccountId)]].reverse)
    val cutoff = ids.iterator.map { id =>
      val limit = if start.online(id).agent.nonEmpty then
        start.lastSeen.get(id).map(_.plusSeconds(rules.agentTimeoutSec.toLong))
      else start.manualUntil.get(id)
      id -> limit
    }.toMap

    def taken(id: AccountId, a: AvatarState): Set[Tile] =
      Occupancy.taken(state, id, a.scene, pending)

    def offer(id: AccountId): Unit =
      val avatar = state.online(id)
      val limit = cutoff(id)
      if avatar.agent.nonEmpty && limit.isEmpty then
        // A missing activity mark cannot authorize even a past step.
        agenda.enqueue((now, 0, id))
      else
        Movement.nextDue(avatar.state) match
          case Some(due) if !now.isBefore(due) && limit.forall(due.isBefore) =>
            agenda.enqueue((due, 1, id))
          case _ => limit.filterNot(now.isBefore).foreach(t => agenda.enqueue((t, 0, id)))

    def update(id: AccountId, result: MovementAdvance): Unit =
      val previous = state.online(id)
      val agent = previous.agent.map(a => a.copy(body = BodyPlanner.record(a.body, result.landed)))
      val changed = OnlineAvatar(result.state, agent)
      val lease = for
        until <- start.manualUntil.get(id) if now.isBefore(until)
        at <- result.landedAt if open(snapshot, result.state.scene)
      yield at.plusSeconds(20L)
      val manual = lease.fold(state.manualUntil) { until =>
        state.manualUntil.updated(id, summon[Ordering[Timestamp]].max(until, state.manualUntil(id)))
      }
      state = state.copy(online = state.online.updated(id, changed), manualUntil = manual)

    if ids.size == 1 then
      val id = ids.head
      val current = start.online(id)
      val a = current.state
      val grid = snapshot.campus.scenes(a.scene).grid
      val occupied = taken(id, a)
      val result = if current.agent.nonEmpty && cutoff(id).isEmpty then
        MovementAdvance(Movement.stop(a, occupied, grid), None, Vector.empty)
      else Movement.advance(a, now, occupied, grid, rules, cutoff(id))
      update(id, result)
    else
      ids.foreach(offer)
      while agenda.nonEmpty do
        val (due, kind, id) = agenda.dequeue()
        val a = state.online(id).state
        val grid = snapshot.campus.scenes(a.scene).grid
        val occupied = taken(id, a)
        if kind == 0 then update(id, MovementAdvance(Movement.stop(a, occupied, grid), None, Vector.empty))
        else
          update(id, Movement.advanceOne(a, due, occupied, grid, rules))
          offer(id)
    state.copy(online = state.online ++ ids.iterator.map(id => id -> Vitals.settle(state.online(id), now, rules)))

  private[world] def visiblePeople(
    state: WorldState, id: AccountId, scene: SceneId, seen: Set[Tile]
  ): Map[AccountId, Tile] =
    state.online.iterator.collect {
      case (peer, avatar) if peer != id && avatar.state.scene == scene &&
          seen.contains(avatar.state.position.currentTile) => peer -> avatar.state.position.currentTile
    }.toMap

  private[world] def tick(
    start: WorldState, claims: Map[AccountId, Set[Location]], snapshot: ArtSnapshot,
    now: Timestamp, rules: GameRules
  ): (WorldState, List[WorldNotice], Set[AccountId]) =
    val eligible = start.online.keySet.filter { id =>
      !claims.contains(id) && open(snapshot, start.online(id).state.scene)
    }
    val pending = claims.valuesIterator.flatten.toSet
    var state = prepare(start, eligible, pending, snapshot, now, rules)
    val notices = List.newBuilder[WorldNotice]
    val agents = eligible.iterator.filter { id =>
      state.online(id).agent.isDefined && active(state, id, now, rules)
    }.toList.sorted
    val refresh = eligible.filter { id =>
      state.manualUntil.get(id) != start.manualUntil.get(id) ||
        state.manualUntil.get(id).exists(t => !now.isBefore(t)) ||
        (state.online(id).agent.isDefined && !active(state, id, now, rules))
    }

    // Planning never advances a stride, so a player's view can be reused for this phase.
    def view(id: AccountId, a: AvatarState): Set[Tile] =
      Vision.visible(snapshot.campus.scenes(a.scene).grid, a.position.currentTile, rules.visionRadius)

    agents.foreach { id =>
      val avatar = state.online(id)
      avatar.agent.filter(_.body != BodyState.Idle).foreach { agent =>
        val a = avatar.state
        val seen = view(id, a)
        val people = visiblePeople(state, id, a.scene, seen)
        val stay = agent.body match
          case BodyState.Stay(circle) => Some(circle)
          case _ => None
        val circles = state.landmarks.filter { (circle, mark) =>
          mark match
            case CircleLandmark.Seekable(loc) =>
              loc.scene == a.scene && (seen.contains(loc.tile) || stay.contains(circle))
            case CircleLandmark.AnchorOnly(loc) => loc.scene == a.scene && stay.contains(circle)
        }
        val occupied = Occupancy.taken(state, id, a.scene, pending)
        val grid = snapshot.campus.scenes(a.scene).grid
        val step = BodyPlanner.advance(agent.body, a, grid, seen,
          BodyScene(people, circles, occupied), now, rules, id.hashCode)
        val next = step match
          case BodyStep.Continue(body, moved) => OnlineAvatar(moved, Some(agent.copy(body = body)))
          case BodyStep.Finished(stopped, reason) =>
            notices += WorldNotice.Done(id, state.revisions(id), reason, now)
            OnlineAvatar(stopped, Some(agent.copy(body = BodyState.Idle)))
        state = state.copy(online = state.online.updated(id, next))
      }
    }

    agents.foreach { id =>
      val avatar = state.online(id)
      avatar.agent.foreach { agent =>
        val seen = view(id, avatar.state)
        val people = visiblePeople(state, id, avatar.state.scene, seen).keySet
        if !agent.inView.contains(people) then
          notices += WorldNotice.Sight(id, state.revisions(id), people, now, agent.sightSince)
          val next = avatar.copy(agent = Some(agent.copy(inView = Some(people))))
          state = state.copy(online = state.online.updated(id, next))
      }
    }
    (state, notices.result(), refresh)
