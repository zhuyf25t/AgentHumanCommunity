package services.profile.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.profile.objects.PlayerCard
import services.system.api.{ArtRuntime, Connection, NoRequestMessage}
import services.system.objects.CommandError

/** 读取绑定者本人的公开名片。 */
final case class GetOwnCardMessage(account: AccountId)
    (using art: ArtRuntime)
    extends NoRequestMessage[Either[CommandError, PlayerCard]]:
  override def plan(connection: Connection): IO[Either[CommandError, PlayerCard]] =
    GetCardMessage(account).plan(connection)
