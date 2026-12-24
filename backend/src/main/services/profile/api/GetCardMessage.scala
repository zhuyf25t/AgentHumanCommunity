package services.profile.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.profile.objects.PlayerCard
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** 读取指定账号的公开名片。 */
final case class GetCardMessage(accountId: AccountId)
    extends APIMessage[Either[CommandError, PlayerCard]]:
  override def plan(connection: Connection): IO[Either[CommandError, PlayerCard]] =
    PlayerCardTable.cardOf(connection, accountId)
      .map(_.toRight(CommandError.NotFound("account")))
