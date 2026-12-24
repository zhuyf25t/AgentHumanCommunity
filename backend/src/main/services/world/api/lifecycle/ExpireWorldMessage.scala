package services.world.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{AccountId, ActorKind}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.{Vitals, WorldClock, WorldEdit, WorldRecords}

/** 结算临时交还与失联离场。 */
final case class ExpireWorldMessage(
  account: AccountId,
  expected: AvatarRevision,
  worldPages: Int,
  browserGraceUntil: Option[Timestamp]
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- lift(edit.lock(connection, Set(account)))
      previous <- lift(AvatarTable.loadForUpdate(connection, account))
      state <- lift(edit.view)
      now <- lift(edit.now)
      online = state.online.contains(account)
      delegated = previous.exists(_.delegation == ActorKind.Agent)
      manual = state.manualUntil.get(account)
      handoff = manual.exists(t => !now.isBefore(t))
      agentLive = WorldClock.active(state, account, now, world.rules)
      humanGone = !delegated && worldPages == 0 && browserGraceUntil.forall(t => !now.isBefore(t))
      lost = delegated && !manual.exists(now.isBefore) && !agentLive
      _ <- if !state.revisions.get(account).contains(expected) ||
          !(handoff || (online && (humanGone || lost))) then lift(IO.unit)
        else for
          _ <- EitherT(edit.prepare(Set(account), now))
          _ <- lift(edit.setManualUntil(account, None).whenA(handoff))
          _ <- if online && (lost || humanGone) then lift(edit.leave(connection, account, now))
            else if handoff && online && delegated && agentLive then for
              stored <- lift(WorldRecords.required(connection, account))
              restored = Vitals.restore(stored, now, world.rules)
              revision <- lift(edit.renewRevision(account))
              _ <- stopped(edit, account, Some(AgentState(restored.hp, restored.hpAt, revision)))
            yield ()
            else lift(edit.renewRevision(account).void)
        yield ()
    yield ()).value
