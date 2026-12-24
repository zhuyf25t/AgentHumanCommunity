package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldAction.*
import services.world.utils.WorldEdit

/** 交接操控页时隔离两次输入。 */
final case class ResetWalkMessage(
  account: AccountId
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      _ <- lift(edit.lock(connection, Set(account)))
      current <- lift(edit.view)
      alreadyChanged <- lift(edit.revisionChanged(account))
      now <- lift(edit.now)
      expired = current.manualUntil.get(account).exists(t => !now.isBefore(t))
      _ <- if alreadyChanged || expired || !current.online.get(account).exists(_.agent.isEmpty) then lift(IO.unit)
        else for
          _ <- EitherT(edit.prepare(Set(account), now))
          _ <- stopped(edit, account, None)
          _ <- lift(edit.renewRevision(account))
        yield ()
    yield ()).value
