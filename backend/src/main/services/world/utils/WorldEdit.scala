package services.world.utils

import cats.effect.{IO, Ref, Resource}
import cats.syntax.all.*
import java.util.UUID
import scala.util.Random
import services.identity.objects.AccountId
import services.social.objects.CircleId
import services.system.api.Connection
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason, Timestamp}
import services.world.api.WorldRuntime
import services.world.objects.*
import services.world.tables.AvatarTable

/** Per-connection overlay. Only the affected keys are applied to the current state on commit. */
private[world] final class WorldEdit private (
  world: WorldRuntime,
  private[world] val snapshot: ArtSnapshot,
  sampledTime: IO[Timestamp],
  held: Ref[IO, Set[AccountId]],
  changes: Ref[IO, WorldEdit.Changes]
):
  private[world] def now: IO[Timestamp] = sampledTime
  private[world] def locked: IO[Set[AccountId]] = held.get
  private[world] def revisionChanged(id: AccountId): IO[Boolean] = changes.get.map(_.revisions.contains(id))

  private[world] def lock(connection: Connection, accounts: Set[AccountId]): IO[Unit] =
    held.get.flatMap { current =>
      if accounts.subsetOf(current) then IO.unit
      else if current.nonEmpty then
        IO.raiseError(new IllegalStateException("World participants must be declared before locking"))
      else
        val register = world.current.update { case (s, pending) =>
          (s, pending ++ accounts.iterator.map(_ -> Set.empty[Location]))
        }
        val release = world.current.update { case (s, pending) => (s, pending -- accounts) }
        val all = accounts.toList.sorted.traverse_(id => world.locks.hold(id))
        connection.hold(all *> Resource.make(register)(_ => release)) *> held.set(accounts)
    }

  private[world] def view: IO[WorldState] =
    changes.get.flatMap(delta => world.current.get.map(pair => delta.overlay(pair._1)))

  private[world] def withPending: IO[(WorldState, Set[Location])] =
    for
      delta <- changes.get
      mine <- held.get
      latest <- world.current.get
    yield (delta.overlay(latest._1), (latest._2 -- mine).valuesIterator.flatten.toSet)

  private[world] def prepare(
    accounts: Set[AccountId], now: Timestamp
  ): IO[Either[CommandError, Unit]] =
    change { (state, pending) =>
      val prepared = WorldClock.prepare(state, accounts, pending, snapshot, now, world.rules)
      val avatars = accounts.iterator.flatMap(id => prepared.online.get(id).map(a => id -> Some(a))).toMap
      val renewed = prepared.manualUntil.filter((id, until) =>
        accounts.contains(id) && !state.manualUntil.get(id).contains(until))
      Right((avatars, renewed))
    }.flatMap {
      case Left(error) => IO.pure(Left(error))
      case Right(renewed) =>
        changes.update(c => c.copy(leases = c.leases ++ renewed.map((id, t) => id -> Some(t)))).as(Right(()))
    }

  /** Other transactions still see old positions and also avoid our new reservations. */
  private[world] def change[A](
    decide: (WorldState, Set[Location]) =>
      Either[CommandError, (Map[AccountId, Option[OnlineAvatar]], A)]
  ): IO[Either[CommandError, A]] =
    IO.uncancelable { _ =>
      for
        mine <- held.get
        delta <- changes.get
        result <- world.current.modify { case original @ (committed, pending) =>
          val state = delta.overlay(committed)
          val others = (pending -- mine).valuesIterator.flatten.toSet
          val proposal = decide(state, others).flatMap { (updates, value) =>
            require(updates.keySet.subsetOf(mine), "Missing world lock")
            val reservations = updates.map((id, avatar) =>
              id -> avatar.fold(Set.empty[Location])(Occupancy.reserved))
            val claimed = reservations.valuesIterator.flatten.toVector
            val fixed = (state.online -- updates.keySet).valuesIterator.flatMap(Occupancy.reserved).toSet
            Either.cond(claimed.distinct.size == claimed.size && !claimed.exists(loc =>
              others.contains(loc) || fixed.contains(loc)),
              (reservations, updates, value), CommandError.Conflict(ConflictReason.NoFreeLanding))
          }
          proposal match
            case Left(error) => (original, Left(error))
            case Right((reserved, updates, value)) =>
              ((committed, pending ++ reserved), Right((updates, value)))
        }
        value <- result match
          case Left(error) => IO.pure(Left(error))
          case Right((updates, value)) =>
            changes.update(c => c.copy(avatars = c.avatars ++ updates)).as(Right(value))
      yield value
    }

  private[world] def reserveEntry(
    account: AccountId, zone: Zone, choices: Vector[Location]
  ): IO[Either[CommandError, Location]] =
    val campus = snapshot.campus
    val legal = choices.filter { loc =>
      loc.scene == zone.outdoor && campus.scenes.get(loc.scene).exists(m =>
        m.zoneId == zone.id && m.reachable.contains(loc.tile) && TerrainGrid.walkable(m.grid, loc.tile))
    }
    reserve(account, zone.id, legal) { (state, pending) =>
      val members = state.online.keySet.filter(id =>
        campus.scenes.get(state.online(id).state.scene).exists(_.zoneId == zone.id))
      val applicants = pending.keySet.filter(id => pending(id).exists(loc =>
        campus.scenes.get(loc.scene).exists(_.zoneId == zone.id)))
      for
        _ <- Either.cond(campus.zones.contains(zone), (), CommandError.NotFound("zone"))
        _ <- Either.cond(!state.online.contains(account), (), CommandError.Conflict(ConflictReason.InZone))
        _ <- Either.cond((members ++ applicants - account).size < zone.capacity, (),
          CommandError.Conflict(ConflictReason.ZoneFull))
      yield ()
    }

  private[world] def reservePortal(
    account: AccountId, portal: Portal, choices: Vector[Location]
  ): IO[Either[CommandError, Location]] =
    snapshot.campus.scenes.get(portal.destination.scene) match
      case None => IO.pure(Left(CommandError.NotFound("destination")))
      case Some(target) =>
        val legal = TerrainGrid.arrivals(target, portal.destination.tile).toSet
        reserve(account, target.zoneId, choices.filter(legal.contains)) { (state, _) =>
          val valid = for
            avatar <- state.online.get(account)
            from <- snapshot.campus.scenes.get(avatar.state.scene)
            if from.zoneId == target.zoneId && from.scene != target.scene
            if from.grid.portals.get(portal.entrance).contains(portal)
            current = avatar.state.position.currentTile
            if TerrainGrid.adjacent(current, portal.entrance)
            if Vision.visible(from.grid, current, world.rules.visionRadius).contains(portal.entrance)
          yield ()
          valid.toRight(CommandError.Invalid("entrance", "unavailable"))
        }

  private def reserve(
    account: AccountId, zone: ZoneId, legal: Vector[Location]
  )(check: (WorldState, Map[AccountId, Set[Location]]) => Either[CommandError, Unit])
      : IO[Either[CommandError, Location]] =
    for
      mine <- held.get
      _ <- IO.raiseUnless(mine.contains(account))(new IllegalStateException("Missing world lock"))
      delta <- changes.get
      shuffled <- IO(Random.shuffle(legal))
      result <- world.current.modify { case original @ (committed, pending) =>
        val state = delta.overlay(committed)
        val blocked = (state.online - account).valuesIterator.flatMap(Occupancy.reserved).toSet ++
          (pending - account).valuesIterator.flatten
        val choice = for
          _ <- Either.cond(snapshot.status.get(zone).exists(_.isOpen), (),
            CommandError.Conflict(ConflictReason.MaintenanceRequired))
          _ <- check(state, pending)
          spot <- shuffled.find(loc => !blocked.contains(loc))
            .toRight(CommandError.Conflict(ConflictReason.NoFreeLanding))
        yield spot
        choice match
          case Left(error) => (original, Left(error))
          case Right(spot) => ((committed, pending.updated(account, pending(account) + spot)), Right(spot))
      }
    yield result

  private[world] def leave(connection: Connection, id: AccountId, now: Timestamp): IO[Unit] =
    for
      state <- view
      avatar <- IO.fromOption(state.online.get(id))(new IllegalStateException("Absent avatar"))
      record <- WorldRecords.required(connection, id)
      _ <- WorldRecords.save(connection, id, AvatarProjection.record(Vitals.settle(avatar, now, world.rules), record))
      removed <- change((_, _) => Right((Map(id -> None), ())))
      _ <- IO.fromEither(removed.leftMap(e => new IllegalStateException(e.toString)))
      _ <- renewRevision(id)
    yield ()

  private[world] def renewRevision(account: AccountId): IO[AvatarRevision] =
    for
      revision <- WorldEdit.fresh
      state <- view
      _ <- state.online.get(account).traverse_ { avatar =>
        val movement = avatar.state.movement.copy(resolvedThrough = None)
        val next = avatar.copy(state = avatar.state.copy(movement = movement),
          agent = avatar.agent.map(_.copy(inView = None)))
        // Rotation cannot release a separately acquired portal reservation.
        held.get.flatMap(mine =>
          IO.raiseUnless(mine.contains(account))(new IllegalStateException("Missing world lock"))) *>
          changes.update(c => c.copy(avatars = c.avatars.updated(account, Some(next))))
      }
      _ <- changes.update(c => c.copy(revisions = c.revisions.updated(account, revision)))
    yield revision

  private[world] def setManualUntil(account: AccountId, until: Option[Timestamp]): IO[Unit] =
    changes.update(c => c.copy(leases = c.leases.updated(account, until)))

  private[world] def renewManualControl(id: AccountId, at: Timestamp): IO[Unit] =
    view.flatMap(_.manualUntil.get(id).filter(at.isBefore).traverse_ { previous =>
      setManualUntil(id, Some(summon[Ordering[Timestamp]].max(previous, at.plusSeconds(20L))))
    })

  private[world] def remember(account: AccountId, at: Timestamp): IO[Unit] =
    changes.update { c =>
      val seen = c.seen.get(account).fold(at)(t => summon[Ordering[Timestamp]].max(at, t))
      c.copy(seen = c.seen.updated(account, seen))
    }

  private[world] def landmark(id: CircleId, value: Option[CircleLandmark]): IO[Unit] =
    changes.update(c => c.copy(circles = c.circles.updated(id, value)))

  private[world] def commit: IO[Unit] =
    changes.get.flatMap { delta =>
      if delta == WorldEdit.Changes() then IO.unit
      else world.current.modify { case (before, pending) =>
        val after = delta.overlay(before)
        val changed = delta.revisions.keySet ++ delta.leases.keySet.filter(id =>
          before.manualUntil.get(id) != after.manualUntil.get(id)) ++ delta.seen.keySet.filter(id =>
          before.lastSeen.get(id) != after.lastSeen.get(id))
        ((after, pending), changed)
      }.flatMap(_.toList.sorted.traverse_(id => world.refreshQueue.tryOffer(id).void))
    }

private[world] object WorldEdit:
  private final case class Changes(
    avatars: Map[AccountId, Option[OnlineAvatar]] = Map.empty,
    revisions: Map[AccountId, AvatarRevision] = Map.empty,
    leases: Map[AccountId, Option[Timestamp]] = Map.empty,
    seen: Map[AccountId, Timestamp] = Map.empty,
    circles: Map[CircleId, Option[CircleLandmark]] = Map.empty
  ):
    private[world] def overlay(state: WorldState): WorldState =
      def patch[K, V](before: Map[K, V], changes: Map[K, Option[V]]): Map[K, V] =
        changes.foldLeft(before) { case (current, (key, value)) =>
          value.fold(current - key)(v => current.updated(key, v))
        }
      state.copy(
        online = patch(state.online, avatars),
        revisions = state.revisions ++ revisions,
        manualUntil = patch(state.manualUntil, leases),
        lastSeen = seen.foldLeft(state.lastSeen) { case (times, (id, at)) =>
          times.updated(id, times.get(id).fold(at)(t => summon[Ordering[Timestamp]].max(t, at)))
        },
        landmarks = patch(state.landmarks, circles)
      )

  private[world] def fresh: IO[AvatarRevision] =
    IO(UUID.randomUUID().toString.replace("-", "")).flatMap { raw =>
      IO.fromEither(AvatarRevision.parse(raw).leftMap(msg => new IllegalStateException(msg)))
    }

  private[world] def clock: IO[Timestamp] = IO.realTimeInstant.map(Timestamp.fromInstant)

  private[world] def open(connection: Connection, world: WorldRuntime): IO[WorldEdit] =
    world.art.pin(connection).flatMap { snapshot =>
      connection.once(world.editKey, Resource.eval {
        for
          sampled <- clock.memoize
          held <- Ref.of[IO, Set[AccountId]](Set.empty)
          delta <- Ref.of[IO, Changes](Changes())
          edit = new WorldEdit(world, snapshot, sampled, held, delta)
          _ <- connection.afterCommit(edit.commit)
        yield edit
      })
    }
