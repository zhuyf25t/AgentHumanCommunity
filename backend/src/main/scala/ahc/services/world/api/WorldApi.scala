package ahc.services.world.api

import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.world.objects.*
import cats.effect.std.Queue
import java.util.UUID
import ahc.services.world.tables.WorldTables
import ahc.shared.{Blocker, CommandError, KeyedLocks}
import ahc.shared.SharedTypes.{Mp, Timestamp}
import cats.data.OptionT
import cats.effect.{IO, Ref}
import cats.effect.kernel.Unique
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*


private[ahc] enum BodyNotice:
  case Hit(target: AccountId, by: AccountId, handle: Handle, hp: Int, knockedOut: Boolean,
           controller: Controller, witnesses: Set[AccountId], at: Timestamp)
  case Sight(account: AccountId, visible: Set[AccountId], at: Timestamp)
  case Done(account: AccountId, reason: String, at: Timestamp)

trait WorldApi: // [FROZEN]
  private[ahc] def circleDestination(id: AccountId, center: Tile): IO[Option[Tile]]
  private[ahc] def bodyMode(id: AccountId): IO[BodyMode]
  private[ahc] def setBody(id: AccountId, mode: BodyMode, follow: Option[AccountId], circle: Option[UUID]): IO[Either[CommandError, Unit]]
  private[ahc] def bodyCircle(id: UUID, center: Option[(Tile, Boolean)]): IO[Unit]
  private[ahc] def bodyNotices: fs2.Stream[IO, BodyNotice]
  def visible(from: Tile): Set[Tile]
  def repel(actor: Actor, target: AccountId): IO[Either[CommandError, AvatarView]]
  private[ahc] def checkSocial(account: AccountId): IO[Either[CommandError, Unit]]
  def takeCorrection(account: AccountId): IO[Option[Rewind]]
  def info: IO[WorldInfo] // [FROZEN]
  def enter(account: AccountId): IO[SelfStatus]
  def leave(account: AccountId): IO[Unit]
  /** `seq`：浏览器为每个 Walk 递增的序号（066），回带在确认与回滚里；旧客户端不带。 */
  def walk(account: AccountId, dir: Facing, seq: Option[Long] = None): IO[Either[CommandError, WalkResult]]
  def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]]
  def selfStatus(account: AccountId): IO[Option[SelfStatus]]
  def snapshotAll: IO[Unit]
  def avatars: IO[List[AvatarView]] // [FROZEN]
  def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] // [FROZEN]
  private[ahc] def spendGroupMessage(account: AccountId, cost: Mp): IO[Either[CommandError, Unit]] =
    spend(account, cost).map(_.void)
  def delegation(account: AccountId): IO[ActorKind] // [FROZEN]
  def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] // [FROZEN]
  def agentSeen(account: AccountId): IO[Unit] // [FROZEN]
  def agentLastSeen(account: AccountId): IO[Option[Timestamp]] // [FROZEN]
  def moveTo(actor: Actor, target: Tile): IO[Either[CommandError, MoveTicket]] // [FROZEN]
  def advance: IO[Unit] // [FROZEN]

object WorldApi:
  private final case class OnlineAvatar(
      state: AvatarState,
      agent: Option[AgentState],
      snapshot: Option[Unique.Token] = None,
      persisting: Boolean = false
  ):
    def delegation: ActorKind = if agent.isDefined then ActorKind.Agent else ActorKind.Human

  private val rules = GameRules.default
  private val notInWorld = CommandError.Conflict("notInWorld")

  val m0Placeholder: WorldApi = new WorldApi:
    def repel(actor: Actor, target: AccountId) = IO.pure(Left(notInWorld))
    def checkSocial(account: AccountId) = IO.pure(Right(()))
    def visible(from: Tile): Set[Tile] = Set(from)
    def takeCorrection(account: AccountId): IO[Option[Rewind]] = IO.pure(None)
    def circleDestination(id: AccountId, center: Tile) = IO.pure(None)
    def bodyMode(id: AccountId) = IO.pure(BodyMode.Idle)
    def setBody(id: AccountId, mode: BodyMode, follow: Option[AccountId], circle: Option[UUID]) = IO.pure(Left(notInWorld))
    def bodyCircle(id: UUID, center: Option[(Tile, Boolean)]) = IO.unit
    def bodyNotices = fs2.Stream.empty
    private val spawn = Tile(50, 37)
    val info: IO[WorldInfo] = IO.pure(
      WorldInfo(MapMeta("m0-placeholder", 100, 75, 16, spawn, "© OpenStreetMap contributors (ODbL)"), rules)
    )
    def enter(account: AccountId): IO[SelfStatus] =
      IO.pure(SelfStatus(AvatarView(account, spawn, Facing.S, Controller.Human), rules.mpMax, None, None))
    def leave(account: AccountId): IO[Unit] = IO.unit
    def walk(account: AccountId, dir: Facing, seq: Option[Long]): IO[Either[CommandError, WalkResult]] = IO.pure(Left(notInWorld))
    def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] = IO.pure(Left(notInWorld))
    def selfStatus(account: AccountId): IO[Option[SelfStatus]] = IO.pure(None)
    def delegation(account: AccountId): IO[ActorKind] = IO.pure(ActorKind.Human)
    def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] = IO.unit
    def agentSeen(account: AccountId): IO[Unit] = IO.unit
    def agentLastSeen(account: AccountId): IO[Option[Timestamp]] = IO.pure(None)
    def moveTo(actor: Actor, target: Tile): IO[Either[CommandError, MoveTicket]] = IO.pure(Left(notInWorld))
    def advance: IO[Unit] = IO.unit
    def snapshotAll: IO[Unit] = IO.unit
    def avatars: IO[List[AvatarView]] = IO.pure(Nil)
    def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] = IO.pure(Left(notInWorld))

  def live(map: LoadedMap, xa: Transactor[IO], clock: IO[Timestamp] = Timestamp.now): IO[WorldApi] = // [FROZEN]
    for
      online <- Ref.of[IO, Map[AccountId, OnlineAvatar]](Map.empty)
      delegations <- Ref.of[IO, Map[AccountId, ActorKind]](Map.empty)
      lastSeen <- Ref.of[IO, Map[AccountId, Timestamp]](Map.empty)
      changes <- Queue.unbounded[IO, BodyNotice]
      landmarks <- Ref.of[IO, Map[UUID, (Tile, Boolean)]](Map.empty)
      locks <- KeyedLocks.create[AccountId]
    yield new WorldApi:
      val info: IO[WorldInfo] = IO.pure(WorldInfo(map.meta, rules))

      def visible(from: Tile): Set[Tile] = Vision.visible(map.grid, from, rules.visionRadius)

      def circleDestination(id: AccountId, center: Tile): IO[Option[Tile]] = online.get.map { current =>
        current.get(id).flatMap { avatar =>
          val here = avatar.state.tile
          val taken = occupied(id, current)
          val radius = rules.circleRadius.ceil.toInt
          val choices = for
            y <- center.y - radius to center.y + radius
            x <- center.x - radius to center.x + radius
            tile = Tile(x, y)
            if tile.distanceTo(center) <= rules.circleRadius && map.grid.isWalkable(tile) && !taken(tile)
          yield tile
          choices.sortBy(t => (t.distanceTo(center), t.distanceTo(here), t.y, t.x))
            .find(t => PathFinder.acrossMap(map.grid, here, t).isDefined)
        }
      }

      def bodyMode(id: AccountId) = online.get.map(_.get(id).flatMap(_.agent).fold(BodyMode.Idle)(_.body.mode))
      def bodyNotices = fs2.Stream.fromQueueUnterminated(changes)
      def bodyCircle(id: UUID, center: Option[(Tile, Boolean)]) = landmarks.update(_.updatedWith(id)(_ => center))

      def setBody(id: AccountId, mode: BodyMode, follow: Option[AccountId], circle: Option[UUID]) = locks.withKey(id) {
        landmarks.get.flatMap { known =>
          online.modify { current =>
            current.get(id) match
              case None => (current, Left(notInWorld))
              case Some(a) if a.agent.isEmpty => (current, Left(CommandError.Paused(List(Blocker.HumanControl))))
              case Some(a) =>
                val invalid = mode match
                  case BodyMode.GoTo(t) if !map.grid.isWalkable(t) => Some(CommandError.Invalid("target", "blocked"))
                  case BodyMode.Follow(_) if !follow.flatMap(current.get).exists(p => visible(a.state.tile)(p.state.tile)) =>
                    Some(CommandError.NotFound("handle"))
                  case BodyMode.Stay(_) if !circle.exists(known.contains) => Some(CommandError.NotFound("circle"))
                  case _ => None
                invalid match
                  case Some(error) => (current, Left(error))
                  case None =>
                    val agent = a.agent.map(_.copy(body = BodyState(mode), follow = follow, circle = circle))
                    val stopped = Movement.stop(a.state, occupied(id, current), map.grid)
                    (current.updated(id, a.copy(state = stopped, agent = agent)), Right(()))
          }
        }
      }

      def avatars: IO[List[AvatarView]] = (clock, online.get).mapN { (now, current) =>
        current.iterator.map { (account, avatar) =>
          view(account, avatar.state, avatar.agent.map(AgentState.settle(_, now, rules)))
        }.toList
      }

      // 在线角色与 controller 使用同一份状态。离线时才从托管缓存读取。
      private def cachedDelegation(account: AccountId): OptionT[IO, ActorKind] =
        OptionT(online.get.map(_.get(account).map(_.delegation)))
          .orElse(OptionT(delegations.get.map(_.get(account))))

      private def delegationUnderLock(account: AccountId): IO[ActorKind] =
        cachedDelegation(account).getOrElseF(WorldTables.delegation(account).transact(xa).flatTap { value =>
          delegations.update(_.updated(account, value))
        })

      def delegation(account: AccountId): IO[ActorKind] =
        cachedDelegation(account).getOrElseF(locks.withKey(account)(delegationUnderLock(account)))

      def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] = locks.withKey(account) {
        clock.flatMap { now =>
          IO.uncancelable { _ =>
            val updateDelegation = WorldTables.setDelegation(account, delegation)
            online.get.map(_.get(account)).flatMap {
              case None =>
                (WorldTables.loadOrCreate(account, map.meta.spawn, now, rules) *> updateDelegation).transact(xa).void
              case Some(avatar) if avatar.delegation == delegation =>
                updateDelegation.transact(xa).void
              case Some(_) =>
                suspendSnapshots(account).flatMap(_.traverse_ { avatar =>
                  val persist = avatar.agent match
                    case None =>
                      updateDelegation.map { (hp, since) =>
                        avatar.copy(state = stopMoving(avatar.state), agent = Some(AgentState.settle(AgentState(hp, since), now, rules)))
                      }
                    case Some(agent) =>
                      val state = settled(avatar.state, now)
                      val hp = AgentState.settle(agent, now, rules).hp
                      // Save MP and vitals_at with HP so a later switch starts from the same settlement.
                      WorldTables.setHumanDelegation(account, state.mp, hp, state.vitalsAt)
                        .as(avatar.copy(state = stopMoving(state), agent = None))
                  persist.transact(xa)
                    .onError { case _ => online.update(_.updated(account, avatar)) }
                    .flatMap(next => online.update { current =>
                      // A route may be crossing another avatar when control changes.
                      val stopped = Movement.stop(next.state, occupied(account, current), map.grid)
                      current.updated(account, next.copy(state = stopped))
                    })
                })
            } *> delegations.update(_.updated(account, delegation))
          }
        }
      }

      def agentSeen(account: AccountId): IO[Unit] = clock.flatMap { now =>
        lastSeen.update { current =>
          if current.get(account).exists(now.isBefore) then current else current.updated(account, now)
        }
      }

      def agentLastSeen(account: AccountId): IO[Option[Timestamp]] = lastSeen.get.map(_.get(account))

      private def view(id: AccountId, state: AvatarState, agent: Option[AgentState]): AvatarView =
        AvatarView(id, state.tile, state.facing, agent.fold[Controller](Controller.Human)(s => Controller.Agent(s.hp)))

      private def status(id: AccountId, avatar: OnlineAvatar): SelfStatus =
        SelfStatus(view(id, avatar.state, avatar.agent), avatar.state.mp, avatar.state.socialCooldownUntil, avatar.state.route)

      private def stopMoving(state: AvatarState): AvatarState =
        state.copy(stride = None, path = Nil, queued = Nil, target = None, correction = None)

      private def occupied(id: AccountId, current: Map[AccountId, OnlineAvatar]): Set[Tile] =
        current.iterator.filterNot(_._1 == id).flatMap { (_, avatar) =>
          Iterator.single(avatar.state.tile) ++ avatar.state.stride.iterator.filterNot(_.through).map(_.to)
        }.toSet

      private def settled(state: AvatarState, now: Timestamp): AvatarState =
        if now.isBefore(state.vitalsAt) then state
        else state.copy(mp = Vitals.regenMp(state.mp, state.vitalsAt, now, rules), vitalsAt = now,
          socialCooldownUntil = state.socialCooldownUntil.filter(now.isBefore))

      private def settled(avatar: OnlineAvatar, now: Timestamp): OnlineAvatar =
        avatar.copy(state = settled(avatar.state, now), agent = avatar.agent.map(AgentState.settle(_, now, rules)))

      // 调用方持锁；数据库绝不在 Ref.modify 的可重试函数中访问。
      private def modifyOnline[A](id: AccountId, now: Timestamp)(f: OnlineAvatar => (OnlineAvatar, A)): IO[Option[A]] =
        online.modify { current =>
          current.get(id) match
            case None => (current, None)
            case Some(previous) =>
              val (next, result) = f(settled(previous, now))
              (current.updated(id, next), Some(result))
        }

      def enter(account: AccountId): IO[SelfStatus] = locks.withKey(account) {
        clock.flatMap { now =>
          modifyOnline(account, now)(avatar => (avatar, status(account, avatar))).flatMap {
            case Some(existing) => IO.pure(existing)
            case None =>
              for
                cached <- delegations.get.map(_.get(account))
                loaded <- (WorldTables.loadOrCreate(account, map.meta.spawn, now, rules), WorldTables.cooldown(account)).tupled.transact(xa)
                (row, cooldown) = loaded
                (tile, mp, hp, since, storedDelegation) = row
                delegation = cached.getOrElse(storedDelegation)
                preferred = if map.grid.isWalkable(tile) then tile else map.meta.spawn
                agent = Option.when(delegation == ActorKind.Agent)(AgentState(hp, since))
                _ <- delegations.update(_.updated(account, delegation))
                self <- online.modify { current =>
                  val spawn = Movement.nearestFree(map.grid, preferred, occupied(account, current)).getOrElse(preferred)
                  val avatar = settled(OnlineAvatar(AvatarState(spawn, Facing.S, mp, since, spawn, socialCooldownUntil = cooldown), agent), now)
                  (current.updated(account, avatar), status(account, avatar))
                }
              yield self
          }
        }
      }

      def selfStatus(account: AccountId): IO[Option[SelfStatus]] = locks.withKey(account) {
        clock.flatMap(now => modifyOnline(account, now)(avatar => (avatar, status(account, avatar))))
      }

      def walk(account: AccountId, dir: Facing, seq: Option[Long]): IO[Either[CommandError, WalkResult]] = locks.withKey(account) {
        clock.flatMap { now =>
          online.modify { current =>
            current.get(account) match
              case None => (current, Left(notInWorld))
              case Some(a) if a.agent.isDefined => (current, Left(CommandError.Forbidden("delegatedToAgent")))
              case Some(previous) =>
                val avatar = settled(previous, now)
                val taken = occupied(account, current)
                // An input may arrive after a deadline but before the next 10 Hz tick.
                val ready = Movement.advance(avatar.state, now, taken, map.grid, rules)
                // 先推进到达再记下序号：推进中产生的回滚只覆盖这个 Walk 之前收到的输入。
                val received = ready.copy(correction = None, walkSeq = seq.orElse(ready.walkSeq))
                val state = Movement.walk(received, dir, now, taken, map.grid, rules)
                val next = avatar.copy(state = state.copy(correction = ready.correction))
                val result = state.correction.fold[WalkResult](WalkResult.Accepted(status(account, next)))(WalkResult.Corrected.apply)
                (current.updated(account, next), Right(result))
          }
        }
      }

      def takeCorrection(account: AccountId): IO[Option[Rewind]] =
        online.modify { current =>
          current.get(account).filter(_.state.correction.isDefined) match
            case None => (current, None)
            case Some(a) => (current.updated(account, a.copy(state = a.state.copy(correction = None))), a.state.correction)
        }

      def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] = locks.withKey(actor.account.id) {
        val id = actor.account.id
        delegationUnderLock(id).flatMap { delegation =>
          (actor.via, delegation) match
            case (ActorKind.Human, ActorKind.Agent) =>
              IO.pure(Left(CommandError.Forbidden("delegatedToAgent")))
            case (ActorKind.Agent, ActorKind.Human) =>
              IO.pure(Left(CommandError.Paused(List(Blocker.HumanControl))))
            case _ =>
              clock.flatMap { now =>
                online.modify { current =>
                  current.get(id) match
                    case None => (current, Left(notInWorld))
                    case Some(_) if !map.grid.isWalkable(target) => (current, Left(CommandError.Invalid("target", "目标格须在地图内且可行走")))
                    case Some(previous) =>
                      val avatar = settled(previous, now)
                      Movement.nearestFree(map.grid, target, occupied(id, current)) match
                        case None => (current, Left(CommandError.Invalid("target", "occupied")))
                        case Some(tile) =>
                          Vitals.spend(avatar.state.mp, Vitals.teleportCost(avatar.state.tile, target, rules)) match
                            case Left(error) => (current, Left(error))
                            case Right(mp) =>
                              val next = avatar.copy(state = stopMoving(avatar.state).copy(tile = tile, lastFree = tile, mp = mp))
                              (current.updated(id, next), Right(status(id, next)))
                }
              }
        }
      }

      def checkSocial(account: AccountId): IO[Either[CommandError, Unit]] = locks.withKey(account) {
        for
          current <- online.get
          until <- current.get(account) match
            case Some(a) => IO.pure(a.state.socialCooldownUntil)
            case None => WorldTables.cooldown(account).transact(xa)
          now <- clock
        yield until.filter(now.isBefore).fold[Either[CommandError, Unit]](Right(()))(at => Left(CommandError.Cooldown(at)))
      }

      def repel(actor: Actor, target: AccountId): IO[Either[CommandError, AvatarView]] =
        val by = actor.account.id
        if actor.via != ActorKind.Human then IO.pure(Left(CommandError.Forbidden("humanOnly")))
        else if by == target then IO.pure(Left(CommandError.Forbidden("self")))
        else
          val (first, second) = if by.value.toString < target.value.toString then (by, target) else (target, by)
          locks.withKey(first)(locks.withKey(second)(IO.uncancelable { _ =>
            clock.flatMap { now =>
              online.modify { current =>
                val hit = for
                  sender <- current.get(by).map(settled(_, now)).toRight(notInWorld)
                  _ <- Either.cond(sender.agent.isEmpty, (), CommandError.Forbidden("delegatedToAgent"))
                  victim <- current.get(target).map(settled(_, now)).toRight(CommandError.NotFound("target"))
                  agent <- victim.agent.toRight(CommandError.Forbidden("humanTarget"))
                  tile = victim.state.tile
                  _ <- Either.cond(sender.state.tile.distanceTo(tile) <= rules.repelRadius && visible(sender.state.tile)(tile),
                    (), CommandError.OutOfRange(rules.repelRadius))
                  balance <- Vitals.spend(sender.state.mp, rules.repelCost)
                  hp = agent.hp - rules.repelDamage
                  knockedOut = hp.isDepleted
                  destination <- if knockedOut then Movement.nearestFree(map.grid, map.meta.spawn, occupied(target, current))
                    .toRight(CommandError.Conflict("noFreeSpawn")) else Right(tile)
                yield
                  val nextAgent = if knockedOut then AgentState(rules.hpMax, now) else agent.copy(hp = hp)
                  val state = if knockedOut then stopMoving(victim.state).copy(tile = destination, lastFree = destination,
                    socialCooldownUntil = Some(now.plusSeconds(rules.knockoutCooldownSec))) else victim.state
                  val avatar = view(target, state, Some(nextAgent))
                  // Capture witnesses at impact, before a knockout changes the target's position.
                  val witnesses = current.iterator.collect {
                    case (id, a) if a.state.tile.distanceTo(tile) <= rules.visionRadius && visible(a.state.tile)(tile) => id
                  }.toSet
                  val notice = BodyNotice.Hit(target, by, actor.account.handle, hp.value, knockedOut, avatar.controller, witnesses, now)
                  val next = current.updated(by, sender.copy(state = sender.state.copy(mp = balance)))
                    .updated(target, victim.copy(state = state, agent = Some(nextAgent)))
                  (next, (avatar, notice))
                hit match
                  case Left(error) => (current, Left(error))
                  case Right((next, result)) => (next, Right(result))
              }.flatMap(_.traverse { (avatar, notice) => changes.offer(notice).as(avatar) })
            }
          }))

      def moveTo(actor: Actor, target: Tile): IO[Either[CommandError, MoveTicket]] =
        val id = actor.account.id
        locks.withKey(id) {
          clock.flatMap { now =>
            online.modify { current =>
              current.get(id) match
                case None => (current, Left(notInWorld))
                case Some(avatar) if actor.via != avatar.delegation => (current, Left(CommandError.Forbidden("delegation")))
                case Some(avatar) =>
                  val state = avatar.state
                  val seen = visible(state.tile)
                  val result = Movement.route(state, target, seen, occupied(id, current), map.grid, rules)
                  result match
                    case Left(err) => (current, Left(err))
                    case Right(path) =>
                      val start = state.stride.fold(now)(_.arriveAt)
                      val arrival = Timestamp.fromInstant(start.instant.plusMillis(math.round(path.size * 1000.0 / rules.walkSpeedTilesPerSec)))
                      val next = avatar.copy(state = Movement.follow(state, target, path, now, rules))
                      (current.updated(id, next), Right(MoveTicket(path.size, arrival)))
            }
          }
        }

      def advance: IO[Unit] = for
        now <- clock
        snapshot <- online.get
        due = snapshot.iterator.flatMap { (id, a) =>
          a.state.stride.filter(s => !now.isBefore(s.arriveAt)).map(s => (id, s.arriveAt.instant))
        }.toList.sortBy((id, at) => (at, id.value.toString))
        _ <- due.traverse_ { (id, _) =>
          locks.withKey(id) {
            online.update { current =>
              current.get(id).fold(current) { previous =>
                val avatar = settled(previous, now)
                val next = Movement.advance(avatar.state, now, occupied(id, current), map.grid, rules)
                current.updated(id, avatar.copy(state = next))
              }
            }
          }
        }
        centers <- landmarks.get
        _ <- snapshot.iterator.collect { case (id, a) if a.agent.isDefined => id }.toList.traverse_ { id =>
          locks.withKey(id) {
            IO.uncancelable { _ =>
              online.modify { current =>
                current.get(id).flatMap(a => a.agent.map((a, _))) match
                  case None => (current, Nil)
                  case Some((avatar, agent)) =>
                    val seen = visible(avatar.state.tile)
                    val nearby = current.iterator.collect {
                      case (other, a) if other != id && seen(a.state.tile) => other -> a.state.tile
                    }.toMap
                    val visibleIds = nearby.keySet
                    val sight = Option.when(agent.inView != visibleIds)(BodyNotice.Sight(id, visibleIds, now))
                    val planned = if agent.body.mode == BodyMode.Idle then BodyStep(agent.body, avatar.state)
                      else
                        val scene = BodyScene(nearby.values.toSet, agent.follow.flatMap(nearby.get),
                          agent.circle.flatMap(centers.get).map(_._1),
                          centers.valuesIterator.collect { case (t, true) if seen(t) => t }.toSet, occupied(id, current))
                        BodyPlanner.advance(agent.body, avatar.state, map.grid, seen, scene, now, rules, id.value.hashCode)
                    val next = avatar.copy(state = planned.avatar, agent = Some(agent.copy(inView = visibleIds, body = planned.body)))
                    (current.updated(id, next), sight.toList ++ planned.done.map(BodyNotice.Done(id, _, now)))
              }.flatMap(_.traverse_(changes.offer))
            }
          }
        }
      yield ()

      def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] = locks.withKey(account) {
        clock.flatMap(now => spendOnline(account, cost, now))
      }

      override private[ahc] def spendGroupMessage(account: AccountId, cost: Mp): IO[Either[CommandError, Unit]] = locks.withKey(account) {
        clock.flatMap { now =>
          spendOnline(account, cost, now).flatMap {
            case Left(`notInWorld`) =>
              WorldTables.loadOrCreate(account, map.meta.spawn, now, rules).flatMap { (tile, mp, _, since, _) =>
                val balance = Vitals.spend(Vitals.regenMp(mp, since, now, rules), cost)
                balance.traverse_(left => WorldTables.save(account, AvatarState(tile, Facing.S, left, now, tile), None))
                  .as(balance.void)
              }.transact(xa)
            case result => IO.pure(result.void)
          }
        }
      }

      private def spendOnline(account: AccountId, cost: Mp, now: Timestamp): IO[Either[CommandError, SelfStatus]] =
        online.modify { current =>
          current.get(account) match
            case None => (current, Left(notInWorld))
            case Some(previous) =>
              val avatar = settled(previous, now)
              Vitals.spend(avatar.state.mp, cost) match
                case Left(error) => (current, Left(error))
                case Right(balance) =>
                  val next = avatar.copy(state = avatar.state.copy(mp = balance))
                  (current.updated(account, next), Right(status(account, next)))
        }

      // Called under the account lock before a leave or mode change. Drop pending snapshots
      // and prevent new captures while the transaction owns the persisted avatar state.
      private def suspendSnapshots(account: AccountId): IO[Option[OnlineAvatar]] =
        online.modify { current =>
          current.get(account) match
            case None => (current, None)
            case Some(avatar) =>
              val previous = avatar.copy(snapshot = None)
              (current.updated(account, previous.copy(persisting = true)), Some(previous))
        }

      def leave(account: AccountId): IO[Unit] = locks.withKey(account) {
        clock.flatMap { now =>
          IO.uncancelable { _ =>
            suspendSnapshots(account).flatMap(_.traverse_ { avatar =>
              val current = settled(avatar, now)
              WorldTables.save(account, current.state, current.agent.map(_.hp)).transact(xa)
                .onError { case _ =>
                  online.update(_.updated(account, current))
                } *> online.update(_ - account)
            })
          }
        }
      }

      def snapshotAll: IO[Unit] =
        for
          now <- clock
          batch <- IO.unique
          rows <- online.modify { current =>
            val next = current.map { (id, avatar) =>
              id -> (if avatar.persisting then avatar else settled(avatar, now).copy(snapshot = Some(batch)))
            }
            (next, next.iterator.collect { case (id, avatar) if !avatar.persisting => id -> avatar }.toList)
          }
          _ <- rows.traverse_ { (id, avatar) =>
            // Recheck the captured batch after PostgreSQL grants this row lock. A newer
            // snapshot, leave, or mode change supersedes it even at the same game-clock time.
            xa.liftF { lift =>
              sql"SELECT 1 FROM avatars WHERE account_id = ${id.value} FOR UPDATE".query[Int].unique *>
                lift(online.get).flatMap { current =>
                  WorldTables.save(id, avatar.state, avatar.agent.map(_.hp))
                    .whenA(current.get(id).exists(_.snapshot.contains(batch)))
                }
            }
          }
        yield ()
