package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.WorldEdit

/** 记住最近一次有效 Agent 请求。 */
final case class MarkAgentSeenMessage(account: AccountId)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    // The gateway has already reconciled the previous activity deadline under its account lock.
    for
      edit <- WorldEdit.open(connection, world)
      at <- WorldEdit.clock
      _ <- edit.remember(account, at)
    yield Right(())
