package ahc.services.agent.objects

import ahc.services.chat.objects.InboxEntry
import ahc.services.profile.objects.PlayerCard
import ahc.services.social.objects.{Circle, Invitation}
import ahc.services.world.objects.{AvatarView, Encounter, SelfStatus, Tile}
import ahc.shared.JsonConventions.requiredListSchema
import io.circe.Codec
import sttp.tapir.Schema

/** 视野的文字画（README §12.3）：LLM 对二维字符阵列的空间理解远好于坐标列表。
  *
  * @param origin rows(0) 第 0 个字符对应的格子
  * @param rows   (2·viewHalfHeight+1) 行 × (2·viewHalfWidth+1) 列
  * @param legend 字符 → 含义，例如 "." 可走  "#" 障碍  "~" 水  "@" 自己  "H" 人类  "A" Agent  "P" 待接受的圈心  "G" 绿圈心  "Y" 黄圈心
  */
final case class ViewGrid(origin: Tile, rows: List[String], legend: Map[String, String]) derives Codec.AsObject, Schema // [FROZEN]

/** 附近的玩家。distance 为方便 LLM 判断能否互动而给出。 */
final case class NearbyPlayer(card: PlayerCard, avatar: AvatarView, distance: Double) derives Codec.AsObject, Schema // [FROZEN]

/** `GET agent/observe` 的输出（README §7.7）。所有来自他人的文本只出现在名片与消息的数据字段中。
  * `encounters` 只包含尚未确认的遭遇；Agent 下一次 observe 时以 `ack = 最大的 seq` 确认。
  */
final case class Observation( // [FROZEN]
    self: SelfStatus,
    view: ViewGrid,
    players: List[NearbyPlayer],
    circles: List[Circle],
    invitations: List[Invitation],
    inbox: List[InboxEntry],
    encounters: List[Encounter]
) derives Codec.AsObject, Schema
