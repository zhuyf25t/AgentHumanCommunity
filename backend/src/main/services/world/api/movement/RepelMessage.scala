package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason, Timestamp}
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{AvatarProjection, TerrainGrid, Vision, Vitals, WorldEdit, WorldRecords}

/** 从当前完成格判定一次驱赶。 */
final case class RepelMessage(
  actor: Actor, expected: WorldRevision, target: AccountId,
  pilot: PilotLeaseId
)(using world: WorldRuntime, realtime: RealtimeRuntime)
  extends APIMessage[Either[CommandError, RepelResult]]:
  override def plan(connection: Connection): IO[Either[CommandError, RepelResult]] =
    val account = actor.account.id
    val rules = world.rules
    (for
      _ <- check(actor.via == ActorKind.Human, CommandError.Forbidden(ForbiddenReason.HumanOnly))
      _ <- check(target != account, CommandError.Invalid("target", "self"))
      edit <- lift(WorldEdit.open(connection, world))
      _ <- authorize(connection, actor, Some(pilot), expected)
      now <- prepare(connection, edit, Set(account, target))
      state <- lift(edit.view)
      _ <- version(state, account, expected)
      by <- present(state, account)
      _ <- controlled(state, account, actor.via, now, rules)
      scene <- openScene(edit, by.state.scene)
      victim <- accept(state.online.get(target).toRight(CommandError.NotFound("target")))
      agent <- accept(victim.agent.toRight(CommandError.Forbidden(ForbiddenReason.HumanTarget)))
      _ <- controlled(state, target, ActorKind.Agent, now, rules)
      origin = by.state.position.currentTile
      tile = victim.state.position.currentTile
      _ <- check(victim.state.scene == by.state.scene && TerrainGrid.distance(origin, tile) <= rules.repelRadius &&
        Vision.visible(scene.grid, origin, rules.visionRadius).contains(tile), CommandError.OutOfRange(rules.repelRadius))
      witnesses = state.online.collect {
        case (id, a) if a.state.scene == scene.scene &&
          TerrainGrid.distance(a.state.position.currentTile, tile) <= rules.visionRadius &&
          Vision.clearRay(scene.grid, a.state.position.currentTile, tile) => id
      }.toSet
      balance <- accept(Vitals.spend(by.state.mp, rules.repelCost))
      after = by.copy(state = by.state.copy(mp = balance))
      hp = Vitals.health(math.max(0, agent.hp.toInt - rules.repelDamage.toInt))
      injured =
        if hp == Hp.zero then
          val minimum = now.plusSeconds(rules.knockoutCooldownSec.toLong)
          val until = victim.state.socialCooldownUntil.fold(minimum)(t => summon[Ordering[Timestamp]].max(t, minimum))
          OnlineAvatar(victim.state.copy(socialCooldownUntil = Some(until)),
            Some(agent.copy(hp = rules.hpMax, hpAt = now)))
        else victim.copy(agent = Some(agent.copy(hp = hp)))
      _ <- EitherT(edit.change((_, _) => Right((Map(account -> Some(after), target -> Some(injured)), ()))))
      byRecord <- lift(WorldRecords.required(connection, account))
      _ <- lift(WorldRecords.save(connection, account, AvatarProjection.record(after, byRecord)))
      result <-
        if hp == Hp.zero then
          lift(edit.leave(connection, target, now)).map(_ => RepelResult.ReturnedToAtlas(target))
        else
          for
            old <- lift(WorldRecords.required(connection, target))
            _ <- lift(WorldRecords.save(connection, target, AvatarProjection.record(injured, old)))
          yield RepelResult.InScene(AvatarProjection.publicView(target, injured))
      _ <- lift(edit.renew(account, now))
      hit = WorldNotice.Hit(target, account, actor.account.handle, hp, witnesses, now)
      _ <- lift(connection.afterCommit(world.events.offer(hit)))
    yield result).value
