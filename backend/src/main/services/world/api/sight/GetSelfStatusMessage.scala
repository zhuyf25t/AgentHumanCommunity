package services.world.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.{AvatarProjection, Vitals, WorldEdit}

/** 读取本人精确位置与余额。 */
final case class GetSelfStatusMessage(
  account: AccountId, expected: Option[AvatarRevision] = None
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Option[SelfStatus]]]:
  override def plan(connection: Connection): IO[Either[CommandError, Option[SelfStatus]]] =
    for
      edit <- WorldEdit.open(connection, world)
      _ <- edit.lock(connection, Set(account)).whenA(expected.isDefined)
      state <- edit.view
      now <- WorldEdit.clock
    yield Right(state.online.get(account).filter(_ =>
      expected.forall(revision => state.revisions.get(account).contains(revision))).map(a =>
      AvatarProjection.self(account, Vitals.settle(a, now, world.rules))))
