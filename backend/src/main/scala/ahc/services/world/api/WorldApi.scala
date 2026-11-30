package ahc.services.world.api

import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.*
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

trait WorldApi: // [FROZEN]
  def info: IO[WorldInfo] // [FROZEN]
  def enter(account: AccountId): IO[SelfStatus]
  def leave(account: AccountId): IO[Unit]
  def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]]
  def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]]
  def selfStatus(account: AccountId): IO[Option[SelfStatus]]
  def snapshotAll: IO[Unit]
  def avatars: IO[List[AvatarView]] // [FROZEN]
  def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] // [FROZEN]
  def delegation(account: AccountId): IO[ActorKind] // [FROZEN]
  def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] // [FROZEN]
  def agentSeen(account: AccountId): IO[Unit] // [FROZEN]
  def agentLastSeen(account: AccountId): IO[Option[Timestamp]] // [FROZEN]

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
    private val spawn = Tile(50, 37)
    val info: IO[WorldInfo] = IO.pure(
      WorldInfo(MapMeta("m0-placeholder", 100, 75, 16, spawn, "© OpenStreetMap contributors (ODbL)"), rules)
    )
    def enter(account: AccountId): IO[SelfStatus] =
      IO.pure(SelfStatus(AvatarView(account, spawn.center, Controller.Human), rules.mpMax, None))
    def leave(account: AccountId): IO[Unit] = IO.unit
    def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]] = IO.pure(Left(notInWorld))
    def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] = IO.pure(Left(notInWorld))
    def selfStatus(account: AccountId): IO[Option[SelfStatus]] = IO.pure(None)
    def delegation(account: AccountId): IO[ActorKind] = IO.pure(ActorKind.Human)
    def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] = IO.unit
    def agentSeen(account: AccountId): IO[Unit] = IO.unit
    def agentLastSeen(account: AccountId): IO[Option[Timestamp]] = IO.pure(None)
    def snapshotAll: IO[Unit] = IO.unit
    def avatars: IO[List[AvatarView]] = IO.pure(Nil)
    def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] = IO.pure(Left(notInWorld))

  def live(map: LoadedMap, xa: Transactor[IO], clock: IO[Timestamp] = Timestamp.now): IO[WorldApi] = // [FROZEN]
    for
      online <- Ref.of[IO, Map[AccountId, OnlineAvatar]](Map.empty)
      delegations <- Ref.of[IO, Map[AccountId, ActorKind]](Map.empty)
      lastSeen <- Ref.of[IO, Map[AccountId, Timestamp]](Map.empty)
      locks <- KeyedLocks.create[AccountId]
    yield new WorldApi:
      val info: IO[WorldInfo] = IO.pure(WorldInfo(map.meta, rules))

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
                        avatar.copy(agent = Some(AgentState.settle(AgentState(hp, since), now, rules)))
                      }
                    case Some(agent) =>
                      val state = settled(avatar.state, now)
                      val hp = AgentState.settle(agent, now, rules).hp
                      // Save MP and vitals_at with HP so a later switch starts from the same settlement.
                      WorldTables.setHumanDelegation(account, state.mp, hp, state.vitalsAt)
                        .as(avatar.copy(state = state, agent = None))
                  persist.transact(xa)
                    .onError { case _ => online.update(_.updated(account, avatar)) }
                    .flatMap(next => online.update(_.updated(account, next)))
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
        AvatarView(id, state.pos, agent.fold[Controller](Controller.Human)(s => Controller.Agent(s.hp)))

      private def status(id: AccountId, avatar: OnlineAvatar): SelfStatus =
        SelfStatus(view(id, avatar.state, avatar.agent), avatar.state.mp, None)

      private def settled(state: AvatarState, now: Timestamp): AvatarState =
        if now.isBefore(state.vitalsAt) then state
        else state.copy(mp = Vitals.regenMp(state.mp, state.vitalsAt, now, rules), vitalsAt = now)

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
                loaded <- WorldTables.loadOrCreate(account, map.meta.spawn, now, rules).transact(xa)
                (tile, mp, hp, since, storedDelegation) = loaded
                delegation = cached.getOrElse(storedDelegation)
                pos = (if map.grid.isWalkable(tile) then tile else map.meta.spawn).center
                agent = Option.when(delegation == ActorKind.Agent)(AgentState(hp, since))
                avatar = settled(OnlineAvatar(AvatarState(pos, mp, since, Movement.fresh(now, rules)), agent), now)
                _ <- delegations.update(_.updated(account, delegation))
                _ <- online.update(_.updated(account, avatar))
              yield status(account, avatar)
          }
        }
      }

      def selfStatus(account: AccountId): IO[Option[SelfStatus]] = locks.withKey(account) {
        clock.flatMap(now => modifyOnline(account, now)(avatar => (avatar, status(account, avatar))))
      }

      def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]] = locks.withKey(account) {
        clock.flatMap { now =>
          modifyOnline[StepResult](account, now) { avatar =>
            val state = avatar.state
            val (verdict, allowance) = Movement.checkStep(state.pos, to, state.allowance, state.vitalsAt, rules, map.grid.isWalkable)
            verdict match
              case StepVerdict.Accepted(pos, distance) =>
                val next = avatar.copy(state = state.copy(
                  pos = pos, mp = Vitals.chargeWalk(state.mp, distance, rules), allowance = allowance))
                (next, StepResult.Moved(status(account, next)))
              case StepVerdict.Rejected(_) =>
                (avatar.copy(state = state.copy(allowance = allowance)), StepResult.Corrected(state.pos))
          }.map(_.toRight(notInWorld))
        }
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
                modifyOnline[Either[CommandError, SelfStatus]](id, now) { avatar =>
                  val state = avatar.state
                  if !map.grid.isWalkable(target) then
                    (avatar, Left(CommandError.Invalid("target", "目标格须在地图内且可行走")))
                  else
                    Vitals.spend(state.mp, Vitals.teleportCost(state.pos, target, rules)) match
                      case Left(error) => (avatar, Left(error))
                      case Right(mp) =>
                        val next = avatar.copy(state = state.copy(
                          pos = target.center, mp = mp, allowance = Movement.fresh(state.vitalsAt, rules)))
                        (next, Right(status(id, next)))
                }.map(_.getOrElse(Left(notInWorld)))
              }
        }
      }

      def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] = locks.withKey(account) {
        clock.flatMap { now =>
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
        }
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
