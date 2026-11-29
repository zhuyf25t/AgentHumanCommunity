package ahc.services.profile.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.objects.ProfileTypes.*
import ahc.shared.JsonConventions.given
import io.circe.Codec
import io.circe.derivation.ConfiguredEnumCodec
import sttp.tapir.Schema

/** 预设像素形象（README §7.3）。新增形象 = 新增枚举值 + 一张精灵图。 */
enum Sprite derives ConfiguredEnumCodec: // [FROZEN]
  case Scholar, Runner, Painter, Coder, Musician, Gardener, Cyclist, Dreamer

object Sprite:
  given Schema[Sprite] = Schema.derivedEnumeration[Sprite].defaultStringBased

/** 名片中用户可编辑的部分（`PUT profile/card` 的输入）。名片上只有用户主动公开的内容。 */
final case class CardFace( // [FROZEN]
    displayName: DisplayName,
    sprite: Sprite,
    bio: CardBio,
    tags: List[InterestTag]
) derives Codec.AsObject, Schema

object CardFace:
  val maxTags = 8

/** 公开名片 = 不可编辑的身份 + CardFace。 */
final case class PlayerCard(accountId: AccountId, handle: Handle, face: CardFace) derives Codec.AsObject, Schema // [FROZEN]

/** 用户列表的一页，按 handle 升序；`next` 是下一页的起点（不含）。 */
final case class DirectoryPage(cards: List[PlayerCard], next: Option[Handle]) derives Codec.AsObject, Schema // [FROZEN]
