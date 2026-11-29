package ahc.services.identity.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.JsonConventions.given
import io.circe.Codec
import io.circe.derivation.ConfiguredEnumCodec
import sttp.tapir.Schema

/** 全项目唯一的"人 / Agent"二分（README §7.2）。
  * 它永远表示**请求所用的凭证种类**：SessionToken → Human，AgentToken → Agent。
  * 用于：请求主体 `Actor.via`、托管设置 `Presence.delegation`、消息作者 `Author.Player.via`。
  */
enum ActorKind derives ConfiguredEnumCodec: // [FROZEN]
  case Human, Agent

object ActorKind:
  given Schema[ActorKind] = Schema.derivedEnumeration[ActorKind].defaultStringBased

final case class Account(id: AccountId, email: Email, handle: Handle) derives Codec.AsObject, Schema // [FROZEN]

/** 已认证的请求主体。只由 `infrastructure.Auth` 构造；业务代码从不接触原始凭证。`GET identity/me` 直接返回它。 */
final case class Actor(account: Account, via: ActorKind) derives Codec.AsObject, Schema // [FROZEN]
