package services.world.utils

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.system.api.Connection
import services.system.objects.Timestamp
import services.world.objects.*
import services.world.tables.AvatarTable

private[world] object WorldRecords:
  private[world] def required(connection: Connection, id: AccountId): IO[AvatarRecord] =
    AvatarTable.loadForUpdate(connection, id).flatMap(record =>
      IO.fromOption(record)(new IllegalStateException("Online avatar has no stored resources")))

  private[world] def initialize(
    connection: Connection, id: AccountId, now: Timestamp, rules: GameRules
  ): IO[AvatarRecord] =
    AvatarTable.ensure(connection, id, now, rules.mpMax, rules.hpMax) *> required(connection, id)

  private[world] def save(connection: Connection, id: AccountId, record: AvatarRecord): IO[Unit] =
    AvatarTable.saveVitals(connection, id, record.mp, record.mpAt, record.hp, record.hpAt) *>
      record.socialCooldownUntil.traverse_(until => AvatarTable.saveCooldown(connection, id, until))
