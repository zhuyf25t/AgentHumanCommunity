package ahc.services.world.api

import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.*
import ahc.services.world.tables.WorldTables
import ahc.shared.{CommandError, KeyedLocks}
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
      snapshot: Option[Unique.Token] = None,
      leaving: Boolean = false
  )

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

      def avatars: IO[List[AvatarView]] = online.get.map { current =>
        current.iterator.map { (account, avatar) => AvatarView(account, avatar.state.pos, Controller.Human) }.toList
      }

      def delegation(account: AccountId): IO[ActorKind] =
        val cached = OptionT(delegations.get.map(_.get(account)))
        cached.getOrElseF(locks.withKey(account) {
          cached.getOrElseF(WorldTables.delegation(account).transact(xa).flatTap { value =>
            delegations.update(_.updated(account, value))
          })
        })

      def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] = locks.withKey(account) {
        clock.flatMap { now =>
          val persist = WorldTables.loadOrCreate(account, map.meta.spawn, now, rules) *>
            WorldTables.setDelegation(account, delegation)
          IO.uncancelable { _ =>
            persist.transact(xa) *> delegations.update(_.updated(account, delegation))
          }
        }
      }

      def agentSeen(account: AccountId): IO[Unit] = clock.flatMap { now =>
        lastSeen.update { current =>
          if current.get(account).exists(now.isBefore) then current else current.updated(account, now)
        }
      }

      def agentLastSeen(account: AccountId): IO[Option[Timestamp]] = lastSeen.get.map(_.get(account))

      private def status(id: AccountId, state: AvatarState): SelfStatus =
        SelfStatus(AvatarView(id, state.pos, Controller.Human), state.mp, None)

      private def settled(state: AvatarState, now: Timestamp): AvatarState =
        if now.isBefore(state.vitalsAt) then state
        else state.copy(mp = Vitals.regenMp(state.mp, state.vitalsAt, now, rules), vitalsAt = now)

      // 调用方持锁；数据库绝不在 Ref.modify 的可重试函数中访问。
      private def modifyOnline[A](id: AccountId, now: Timestamp)(f: AvatarState => (AvatarState, A)): IO[Option[A]] =
        online.modify { current =>
          current.get(id) match
            case None => (current, None)
            case Some(previous) =>
              val (next, result) = f(settled(previous.state, now))
              (current.updated(id, previous.copy(state = next)), Some(result))
        }

      def enter(account: AccountId): IO[SelfStatus] = locks.withKey(account) {
        clock.flatMap { now =>
          modifyOnline(account, now)(s => (s, status(account, s))).flatMap {
            case Some(existing) => IO.pure(existing)
            case None =>
              WorldTables.loadOrCreate(account, map.meta.spawn, now, rules).transact(xa).flatMap { (tile, mp, since) =>
                val pos = (if map.grid.isWalkable(tile) then tile else map.meta.spawn).center
                val state = settled(AvatarState(pos, mp, since, Movement.fresh(now, rules)), now)
                online.modify(current => (current.updated(account, OnlineAvatar(state)), status(account, state)))
              }
          }
        }
      }

      def selfStatus(account: AccountId): IO[Option[SelfStatus]] = locks.withKey(account) {
        clock.flatMap(now => modifyOnline(account, now)(s => (s, status(account, s))))
      }

      def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]] = locks.withKey(account) {
        clock.flatMap { now =>
          modifyOnline[StepResult](account, now) { state =>
            val (verdict, allowance) = Movement.checkStep(state.pos, to, state.allowance, state.vitalsAt, rules, map.grid.isWalkable)
            verdict match
              case StepVerdict.Accepted(pos, distance) =>
                val next = state.copy(pos = pos, mp = Vitals.chargeWalk(state.mp, distance, rules), allowance = allowance)
                (next, StepResult.Moved(status(account, next)))
              case StepVerdict.Rejected(_) => (state.copy(allowance = allowance), StepResult.Corrected(state.pos))
          }.map(_.toRight(notInWorld))
        }
      }

      def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] = locks.withKey(actor.account.id) {
        val id = actor.account.id
        clock.flatMap { now =>
          modifyOnline[Either[CommandError, SelfStatus]](id, now) { state =>
            if !map.grid.isWalkable(target) then (state, Left(CommandError.Invalid("target", "目标格须在地图内且可行走")))
            else
              Vitals.spend(state.mp, Vitals.teleportCost(state.pos, target, rules)) match
                case Left(error) => (state, Left(error))
                case Right(mp) =>
                  val next = state.copy(pos = target.center, mp = mp, allowance = Movement.fresh(state.vitalsAt, rules))
                  (next, Right(status(id, next)))
          }.map(_.getOrElse(Left(notInWorld)))
        }
      }

      def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] = locks.withKey(account) {
        clock.flatMap { now =>
          online.modify { current =>
            current.get(account) match
              case None => (current, Left(notInWorld))
              case Some(avatar) =>
                val state = settled(avatar.state, now)
                Vitals.spend(state.mp, cost) match
                  case Left(error) => (current, Left(error))
                  case Right(balance) =>
                    val next = state.copy(mp = balance)
                    (current.updated(account, avatar.copy(state = next)), Right(status(account, next)))
          }
        }
      }

      def leave(account: AccountId): IO[Unit] = locks.withKey(account) {
        clock.flatMap { now =>
          IO.uncancelable { _ =>
            online.modify { current =>
              current.get(account) match
                case None => (current, None)
                case Some(avatar) =>
                  val state = settled(avatar.state, now)
                  (current.updated(account, OnlineAvatar(state, leaving = true)), Some(state))
            }.flatMap(_.traverse_ { state =>
              WorldTables.save(List(account -> state)).transact(xa)
                .onError { case _ =>
                  online.update(_.updated(account, OnlineAvatar(state)))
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
              id -> (if avatar.leaving then avatar else OnlineAvatar(settled(avatar.state, now), Some(batch)))
            }
            (next, next.iterator.collect { case (id, a) if !a.leaving => id -> a.state }.toList)
          }
          _ <- rows.traverse_ { (id, state) =>
            // Recheck the captured batch after PostgreSQL grants this row lock. A newer
            // snapshot or leave supersedes it even with identical game-clock timestamps.
            xa.liftF { lift =>
              sql"SELECT 1 FROM avatars WHERE account_id = ${id.value} FOR UPDATE".query[Int].unique *>
                lift(online.get).flatMap { current =>
                  WorldTables.save(List(id -> state)).whenA(current.get(id).exists(_.snapshot.contains(batch)))
                }
            }
          }
        yield ()
