package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.profile.objects.PlayerCard
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.CommandError

/** 读取指定账号的公开名片。 */
final case class GetCardMessage(accountId: AccountId)
    (using art: ArtRuntime)
    extends APIMessage[Either[CommandError, PlayerCard]]:
  override def plan(connection: Connection): IO[Either[CommandError, PlayerCard]] =
    (for
      _ <- EitherT(art.pinCards(connection))
      card <- EitherT.fromOptionF(PlayerCardTable.cardOf(connection, accountId),
        CommandError.NotFound("account"): CommandError)
    yield card).value
