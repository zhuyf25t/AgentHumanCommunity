package services.profile.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.profile.objects.PlayerCard
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** Agent 读取绑定者的公开名片。路由从凭证确定账号，暂停托管时也可读取。 */
final case class GetOwnCardByAgentMessage(account: AccountId)
    extends NoRequestMessage[Either[CommandError, PlayerCard]]:
  override def plan(connection: Connection): IO[Either[CommandError, PlayerCard]] =
    GetCardMessage(account).plan(connection)
