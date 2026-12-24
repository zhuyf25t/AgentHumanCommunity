package services.world.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.realtime.objects.PilotLeaseId
import services.system.api.Connection
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{EvaluateGateMessage, GetWorldPresenceMessage, WorldRuntime}
import services.world.objects.*
import services.world.tables.AvatarTable

/** Shared lock order, authority checks and read-back within the same transaction. */
private[world] object WorldAction:
  private[world] type Decision[A] = EitherT[IO, CommandError, A]

  private[world] def lift[A](io: IO[A]): Decision[A] = EitherT.liftF(io)
  private[world] def accept[A](result: Either[CommandError, A]): Decision[A] = EitherT.fromEither(result)
  private[world] def check(ok: Boolean, error: => CommandError): Decision[Unit] =
    accept(Either.cond(ok, (), error))

  private[world] def openScene(edit: WorldEdit, scene: SceneId): Decision[LoadedMap] =
    accept(edit.snapshot.campus.scenes.get(scene).filter(_ => WorldClock.open(edit.snapshot, scene))
      .toRight(CommandError.Conflict(ConflictReason.MaintenanceRequired)))

  private[world] def present(state: WorldState, id: AccountId): Decision[OnlineAvatar] =
    accept(state.online.get(id).toRight(CommandError.Conflict(ConflictReason.NotInWorld)))

  private[world] def requireRevision(state: WorldState, id: AccountId, expected: AvatarRevision): Decision[Unit] =
    check(state.revisions.get(id).contains(expected), CommandError.Conflict(ConflictReason.StaleWorld))

  private[world] def prepare(
    connection: Connection, edit: WorldEdit, accounts: Set[AccountId], lockRows: Boolean = true
  ): Decision[Timestamp] =
    for
      _ <- lift(edit.lock(connection, accounts))
      _ <- lift(accounts.toList.sorted.traverse_(id => AvatarTable.loadForUpdate(connection, id)).whenA(lockRows))
      now <- lift(edit.now)
      _ <- EitherT(edit.prepare(accounts, now))
    yield now

  private[world] def controlled(
    state: WorldState, id: AccountId, kind: ActorKind, now: Timestamp, rules: GameRules
  ): Decision[Unit] =
    val expired = state.manualUntil.get(id).exists(t => !now.isBefore(t))
    kind match
      case ActorKind.Human =>
        check(!expired && !state.online.get(id).exists(_.agent.isDefined),
          CommandError.Forbidden(ForbiddenReason.DelegatedToAgent))
      case ActorKind.Agent =>
        val reasons = Blocker.ordered.filter {
          case Blocker.AgentOffline => !WorldClock.active(state, id, now, rules)
          case Blocker.HumanControl => state.manualUntil.contains(id) || state.online.get(id).exists(_.agent.isEmpty)
        }
        check(reasons.isEmpty, CommandError.Paused(reasons))

  private[world] def authorize(
    connection: Connection, actor: Actor, pilot: Option[PilotLeaseId], expected: AvatarRevision
  )(using realtime: RealtimeRuntime): Decision[AgentGate] =
    for
      _ <- check((actor.via == ActorKind.Human) == pilot.nonEmpty, CommandError.Forbidden(ForbiddenReason.Pilot))
      gate <- EitherT(GateMessage(actor.account.id, pilot).plan(connection))
      _ <- check(gate.presence.revision == expected, CommandError.Conflict(ConflictReason.StaleWorld))
      _ <- actor.via match
        case ActorKind.Human => check(gate.blockers.contains(Blocker.HumanControl),
          CommandError.Forbidden(ForbiddenReason.DelegatedToAgent))
        case ActorKind.Agent => check(gate.blockers.isEmpty, CommandError.Paused(gate.blockers))
    yield gate

  private[world] def updatedGate(
    connection: Connection, previous: AgentGate, id: AccountId, now: Timestamp
  )(using world: WorldRuntime): Decision[AgentGate] =
    for
      p <- EitherT(GetWorldPresenceMessage(id, previous.presence.worldPages,
        previous.presence.browserGraceUntil).plan(connection))
      gate <- EitherT(EvaluateGateMessage(p, now, world.rules).plan(connection))
    yield gate

  private[world] def replace(
    edit: WorldEdit, id: AccountId, avatar: OnlineAvatar
  ): Decision[Unit] =
    EitherT(edit.change((_, _) => Right((Map(id -> Some(avatar)), ()))))

  private[world] def stopped(
    edit: WorldEdit, id: AccountId, newAgent: Option[AgentState]
  ): Decision[Unit] =
    EitherT(edit.change { (state, pending) =>
      state.online.get(id).toRight(CommandError.Conflict(ConflictReason.NotInWorld)).map { old =>
        val a = old.state
        val grid = edit.snapshot.campus.scenes(a.scene).grid
        val taken = Occupancy.taken(state, id, a.scene, pending)
        val atRest = Movement.stop(a, taken, grid).copy(movement = MovementState())
        (Map(id -> Some(OnlineAvatar(atRest, newAgent))), ())
      }
    })

  private[world] def manualInput(
    connection: Connection, account: AccountId, expected: AvatarRevision, seq: WalkSeq
  )(update: (AvatarState, Set[Tile], WalkGrid, Timestamp) => AvatarState)
    (using world: WorldRuntime): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      now <- prepare(connection, edit, Set(account), lockRows = false)
      state <- lift(edit.view)
      avatar <- present(state, account)
      _ <- requireRevision(state, account, expected)
      _ <- controlled(state, account, ActorKind.Human, now, world.rules)
      scene <- openScene(edit, avatar.state.scene)
      _ <- EitherT(edit.change { (latest, pending) =>
        val s = avatar.state
        val active = s.movement.plan match
          case MovementPlan.Manual(_, queue) => queue.map(_.seq)
          case _ => Nil
        val received = active ++ s.movement.stride.flatMap(_.seq) ++ s.movement.resolvedThrough
        val taken = Occupancy.taken(latest, account, scene.scene, pending)
        val next = if received.exists(last => summon[Ordering[WalkSeq]].gteq(last, seq)) then s
          else update(s, taken, scene.grid, now)
        Right((Map(account -> Some(avatar.copy(state = next))), ()))
      })
    yield ()).value
