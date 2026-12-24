package services.world.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.WorldAction.*
import services.world.utils.WorldEdit

/** 一次取得网关所需的世界状态。 */
final case class GetWorldPresenceMessage(
  account: AccountId,
  worldPages: Int,
  browserGraceUntil: Option[Timestamp]
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Presence]]:
  override def plan(connection: Connection): IO[Either[CommandError, Presence]] =
    (for
      edit <- lift(WorldEdit.open(connection, world))
      delegation <- lift(AvatarTable.delegation(connection, account))
      initial <- lift(edit.view)
      _ <- lift(edit.renewRevision(account).whenA(!initial.revisions.contains(account)))
      state <- lift(edit.view)
      presence = Presence(delegation, state.manualUntil.get(account), state.online.get(account).map(_.state.scene),
        state.revisions(account), worldPages, browserGraceUntil, state.lastSeen.get(account))
      result <- accept(Presence.checked(presence).left.map(msg => CommandError.Invalid("presence", msg)))
    yield result).value
