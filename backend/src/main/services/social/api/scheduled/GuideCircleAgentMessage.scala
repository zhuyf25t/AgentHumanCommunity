package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.social.objects.*
import services.social.tables.{BlockTable, CircleArrivalTable, CircleTable}
import services.social.utils.{CircleAccess, CircleMembership, CircleRules}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.api.{GetWorldInfoMessage, WorldRuntime}
import services.world.objects.{BodyMode, Controller, GameRules, Location, WorldSight}

/** 清扫提交后每人单独复核。先取网关锁再锁圈，保留本人接管及后来指定的目的地。 */
private[social] final case class GuideCircleAgentMessage(circle: CircleId, guidance: CircleGuidance)(
    using runtime: SocialRuntime, world: WorldRuntime, realtime: RealtimeRuntime
) extends APIMessage[Either[CommandError, Unit]]:
  private val account = guidance match
    case CircleGuidance.Approaching(id) => id
    case CircleGuidance.Joined(id) => id

  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      gate <- EitherT(GateMessage(account).plan(connection))
      locked <- if gate.blockers.nonEmpty then EitherT.rightT[IO, CommandError](Option.empty[Circle])
        else EitherT.liftF[IO, CommandError, Option[Circle]](CircleTable.lock(connection, circle))
      _ <- locked match
        case Some(current) if current.phase != CirclePhase.Dissolved && CircleRules.open(snapshot, current.center) =>
          for
            ok <- eligible(connection, current)
            sight <- if ok then CircleAccess.sight(connection, account)
              else EitherT.rightT[IO, CommandError](Option.empty[WorldSight])
            routes <- EitherT.liftF(runtime.circleRoutes.get)
            _ <- sight match
              case Some(view) if canGuide(view, current, info.rules,
                  routes.get(account).contains((circle, view.revision))) =>
                EitherT(CircleMembership.guideAgent(connection, account, current, view.revision))
              case _ => EitherT.rightT[IO, CommandError](())
          yield ()
        case _ => EitherT.rightT[IO, CommandError](())
    yield ()).value

  private def eligible(connection: Connection, current: Circle): EitherT[IO, CommandError, Boolean] =
    guidance match
      case CircleGuidance.Joined(_) => EitherT.rightT(current.members.contains(account))
      case CircleGuidance.Approaching(_) =>
        def pending = CircleArrivalTable.forCircle(connection, circle)
          .map(_.find(p => p.recipient == account && p.acceptedBy == ActorKind.Agent))
        for
          observed <- EitherT.liftF[IO, CommandError, Option[PendingArrival]](pending)
          result <- observed match
            case Some(arrival) if !current.members.contains(account) =>
              for
                _ <- CircleAccess.lockAccounts(connection, Set(account, arrival.sender))
                fresh <- EitherT.liftF(pending)
                blocked <- EitherT.liftF(BlockTable.blocked(connection, account, arrival.sender))
              yield fresh.contains(arrival) && !blocked
            case _ => EitherT.rightT[IO, CommandError](false)
        yield result

  private def canGuide(view: WorldSight, current: Circle, rules: GameRules, ownRoute: Boolean): Boolean =
    val here = view.self.avatar.location
    val idle = view.mode == BodyMode.Idle && view.self.route.isEmpty
    val arrived = CircleRules.inside(current.center, Some(here), rules)
    val sameDestination = view.mode match
      case BodyMode.GoTo(target) =>
        ownRoute && CircleRules.inside(current.center, Some(Location(here.scene, target)), rules) &&
          view.self.route.forall(_.target == target)
      case _ => false
    view.self.avatar.controller != Controller.Human && here.scene == current.center.scene &&
      (guidance match
        case CircleGuidance.Approaching(_) => !arrived && idle
        case CircleGuidance.Joined(_) => arrived && (idle || sameDestination))
