package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.{AvatarProjection, WorldEdit, WorldRecords}

/** 独立保存一名在场角色。 */
final case class SnapshotWorldMessage(account: AccountId)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- lift(edit.lock(connection, Set(account)))
      state <- lift(edit.view)
      _ <- if !state.online.contains(account) then lift(IO.unit)
        else for
          previous <- lift(WorldRecords.required(connection, account))
          _ <- prepare(connection, edit, Set(account), lockRows = false)
          current <- lift(edit.view)
          avatar <- present(current, account)
          _ <- lift(WorldRecords.save(connection, account, AvatarProjection.record(avatar, previous)))
        yield ()
    yield ()).value
