package ahc.services.world.tables

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.{AvatarState, GameRules, Tile}
import ahc.shared.SharedTypes.{Mp, Timestamp}
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.time.{OffsetDateTime, ZoneOffset}
import java.util.UUID

private[world] object WorldTables:
  def loadOrCreate(id: AccountId, spawn: Tile, now: Timestamp, rules: GameRules): ConnectionIO[(Tile, Mp, Timestamp)] =
    val at = now.instant.atOffset(ZoneOffset.UTC)
    sql"""INSERT INTO avatars (account_id, tile_x, tile_y, delegation, mp, hp, vitals_at)
          VALUES (${id.value}, ${spawn.x}, ${spawn.y}, 'human', ${rules.mpMax.value}, ${rules.hpMax.value}, $at)
          ON CONFLICT (account_id) DO NOTHING""".update.run *>
      sql"""SELECT tile_x, tile_y, mp, vitals_at FROM avatars WHERE account_id = ${id.value}"""
        .query[(Int, Int, Double, OffsetDateTime)].unique.map { (x, y, mp, since) =>
          (Tile(x, y), Mp(mp), Timestamp.fromInstant(since.toInstant))
        }

  def delegation(id: AccountId): ConnectionIO[ActorKind] =
    sql"SELECT delegation = 'agent' FROM avatars WHERE account_id = ${id.value}".query[Boolean].option.map {
      case Some(true) => ActorKind.Agent
      case _          => ActorKind.Human
    }

  def setDelegation(id: AccountId, delegation: ActorKind): ConnectionIO[Unit] =
    val stored = delegation match
      case ActorKind.Human => "human"
      case ActorKind.Agent => "agent"
    sql"UPDATE avatars SET delegation = $stored WHERE account_id = ${id.value}".update.run.void

  def save(avatars: List[(AccountId, AvatarState)]): ConnectionIO[Unit] =
    val rows = avatars.map { (id, avatar) =>
      val tile = avatar.pos.tile
      (tile.x, tile.y, avatar.mp.value, avatar.vitalsAt.instant.atOffset(ZoneOffset.UTC), id.value)
    }
    Update[(Int, Int, Double, OffsetDateTime, UUID)](
      "UPDATE avatars SET tile_x = ?, tile_y = ?, mp = ?, vitals_at = ? WHERE account_id = ?"
    ).updateMany(rows).void
