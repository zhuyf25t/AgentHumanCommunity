package ahc.services.world.api

import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.*
import ahc.services.world.tables.WorldTables
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Ref}
import cats.effect.std.Mutex
import doobie.Transactor
import doobie.implicits.*

trait WorldApi: // [FROZEN]
  def info: IO[WorldInfo] // [FROZEN]
  def enter(account: AccountId): IO[SelfStatus]
  def leave(account: AccountId): IO[Unit]
  def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]]
  def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]]
  def selfStatus(account: AccountId): IO[Option[SelfStatus]]
  def snapshotAll: IO[Unit]
  def avatars: IO[List[AvatarView]] // [FROZEN]

object WorldApi:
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
    def snapshotAll: IO[Unit] = IO.unit
    def avatars: IO[List[AvatarView]] = IO.pure(Nil)

  def live(map: LoadedMap, xa: Transactor[IO], clock: IO[Timestamp] = Timestamp.now): IO[WorldApi] = // [FROZEN]
    for
      online <- Ref.of[IO, Map[AccountId, AvatarState]](Map.empty)
      lock <- Mutex[IO]
    yield new WorldApi:
      val info: IO[WorldInfo] = IO.pure(WorldInfo(map.meta, rules))

      def avatars: IO[List[AvatarView]] = online.get.map { current =>
        current.iterator.map { (account, state) => AvatarView(account, state.pos, Controller.Human) }.toList
      }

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
              val (next, result) = f(settled(previous, now))
              (current.updated(id, next), Some(result))
        }

      def enter(account: AccountId): IO[SelfStatus] = lock.lock.surround {
        clock.flatMap { now =>
          modifyOnline(account, now)(s => (s, status(account, s))).flatMap {
            case Some(existing) => IO.pure(existing)
            case None =>
              WorldTables.loadOrCreate(account, map.meta.spawn, now, rules).transact(xa).flatMap { (tile, mp, since) =>
                val pos = (if map.grid.isWalkable(tile) then tile else map.meta.spawn).center
                val state = settled(AvatarState(pos, mp, since, Movement.fresh(now, rules)), now)
                online.modify(current => (current.updated(account, state), status(account, state)))
              }
          }
        }
      }

      def selfStatus(account: AccountId): IO[Option[SelfStatus]] = lock.lock.surround {
        clock.flatMap(now => modifyOnline(account, now)(s => (s, status(account, s))))
      }

      def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]] = lock.lock.surround {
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

      def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] = lock.lock.surround {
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

      def leave(account: AccountId): IO[Unit] = lock.lock.surround {
        clock.flatMap(now => modifyOnline(account, now)(s => (s, s))).flatMap {
          case None => IO.unit
          case Some(state) =>
            IO.uncancelable { _ =>
              WorldTables.save(List(account -> state)).transact(xa) *>
                online.modify(current => (current - account, ()))
            }
        }
      }

      def snapshotAll: IO[Unit] = lock.lock.surround {
        clock.flatMap { now =>
          online.modify { current =>
            val next = current.map { (id, state) => id -> settled(state, now) }
            (next, next.toList)
          }
        }.flatMap { rows =>
          if rows.isEmpty then IO.unit else WorldTables.save(rows).transact(xa)
        }
      }
