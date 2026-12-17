package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.agent.objects.AgentEvent
import services.agent.utils.{AgentBuffer, AgentRuntime}
import services.identity.objects.AccountId
import services.identity.tables.AccountTable
import services.realtime.api.{GateMessage, PublishRealtimeMessage, RealtimeRuntime}
import services.realtime.objects.{BusItem, Event}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetSelfStatusMessage, WorldRuntime}
import services.world.objects.{Controller, WorldEvent, WorldNotice}

/** Sight 是会过时的全量样本。Done、Hit 是已经结算的历史事实，保留原版本与发生时间。 */
final case class ConsumeWorldNoticeMessage(notice: WorldNotice)(
  using runtime: AgentRuntime, world: WorldRuntime, realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    def history(account: AccountId, event: AgentEvent, at: Timestamp) =
      runtime.mailbox(account).flatMap(_.update(m =>
        m.copy(buffer = AgentBuffer.append(m.buffer, event, at))))
    def publish(item: BusItem): IO[Unit] =
      tx.live(PublishRealtimeMessage(item)).flatMap {
        case Right(()) => IO.unit
        case Left(_) => IO.raiseError(new IllegalStateException("World notice rejected"))
      }

    notice match
      case WorldNotice.Done(account, revision, reason, at) =>
        connection.afterCommit(history(account, AgentEvent.BodyDone(revision, reason), at)).as(Right(()))
      case WorldNotice.Hit(target, by, handle, hp, witnesses, at) =>
        val feedback: Event.World = Event.World(WorldEvent.Repelled(target, by, hp))
        connection.afterCommit(
          history(target, AgentEvent.Hit(handle, hp), at) *>
            publish(BusItem.Domain(witnesses, feedback)) *>
            publish(BusItem.SelfChanged(target)) *> publish(BusItem.SelfChanged(by))
        ).as(Right(()))
      case WorldNotice.Sight(account, revision, visible, at, since) =>
        (for
          names <- EitherT.liftF(AccountTable.handles(connection, visible))
          gate <- EitherT(GateMessage(account, settleOnRead = true).plan(connection))
          active = gate.blockers.isEmpty && gate.presence.scene.nonEmpty &&
            gate.presence.revision == revision
          _ <- if !active then EitherT.rightT[IO, CommandError](())
              else EitherT(GetSelfStatusMessage(account, Some(revision)).plan(connection)).flatMap {
                case Some(status) if (status.avatar.controller match
                  case Controller.Agent(_) => true
                  case Controller.Human => false) =>
                  EitherT.liftF[IO, CommandError, Unit](connection.afterCommit(
                    runtime.mailbox(account).flatMap(_.update { m =>
                      m.copy(buffer = AgentBuffer.sight(m.buffer, since, names.values.toSet, at))
                    })))
                case _ => EitherT.rightT[IO, CommandError](())
              }
        yield ()).value
