package ahc.services.world.tables

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.{AvatarState, GameRules, Tile}
import ahc.services.world.objects.WorldTypes.Hp
import ahc.shared.SharedTypes.{Mp, Timestamp}
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.time.{OffsetDateTime, ZoneOffset}

private[world] object WorldTables:
  private def actorKind(agent: Boolean): ActorKind = if agent then ActorKind.Agent else ActorKind.Human

  def loadOrCreate(
      id: AccountId, spawn: Tile, now: Timestamp, rules: GameRules
  ): ConnectionIO[(Tile, Mp, Hp, Timestamp, ActorKind)] =
    val at = now.instant.atOffset(ZoneOffset.UTC)
    sql"""INSERT INTO avatars (account_id, tile_x, tile_y, delegation, mp, hp, vitals_at)
          VALUES (${id.value}, ${spawn.x}, ${spawn.y}, 'human', ${rules.mpMax.value}, ${rules.hpMax.value}, $at)
          ON CONFLICT (account_id) DO NOTHING""".update.run *>
      sql"SELECT tile_x, tile_y, mp, hp, vitals_at, delegation = 'agent' FROM avatars WHERE account_id = ${id.value}"
        .query[(Int, Int, Double, Int, OffsetDateTime, Boolean)].unique.map { (x, y, mp, hp, since, agent) =>
          (Tile(x, y), Mp(mp), Hp(hp), Timestamp.fromInstant(since.toInstant), actorKind(agent))
        }

  def delegation(id: AccountId): ConnectionIO[ActorKind] =
    sql"SELECT delegation = 'agent' FROM avatars WHERE account_id = ${id.value}".query[Boolean].option
      .map(agent => actorKind(agent.contains(true)))

  def setDelegation(id: AccountId, delegation: ActorKind): ConnectionIO[(Hp, Timestamp)] =
    val stored = delegation match
      case ActorKind.Human => "human"
      case ActorKind.Agent => "agent"
    sql"UPDATE avatars SET delegation = $stored WHERE account_id = ${id.value} RETURNING hp, vitals_at"
      .query[(Int, OffsetDateTime)].unique.map { (hp, since) =>
        (Hp(hp), Timestamp.fromInstant(since.toInstant))
      }

  def setHumanDelegation(id: AccountId, mp: Mp, hp: Hp, since: Timestamp): ConnectionIO[Unit] =
    val at = since.instant.atOffset(ZoneOffset.UTC)
    sql"""UPDATE avatars SET delegation = 'human', mp = ${mp.value}, hp = ${hp.value}, vitals_at = $at
          WHERE account_id = ${id.value}""".update.run.void

  def save(id: AccountId, avatar: AvatarState, hp: Option[Hp]): ConnectionIO[Unit] =
    val tile = avatar.pos.tile
    val at = avatar.vitalsAt.instant.atOffset(ZoneOffset.UTC)
    val vitals = fr"UPDATE avatars SET tile_x = ${tile.x}, tile_y = ${tile.y}, mp = ${avatar.mp.value}, vitals_at = $at"
    val health = hp.fold(Fragment.empty)(value => fr", hp = ${value.value}")
    (vitals ++ health ++ fr"WHERE account_id = ${id.value}").update.run.void
