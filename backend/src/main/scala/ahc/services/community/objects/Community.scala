package ahc.services.community.objects

import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.world.objects.Tile
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.Timestamp
import io.circe.Codec
import sttp.tapir.Schema

/** M6.3 全服聊天：只给人类，只在内存里（最近 200 条、30 分钟），重启即清空。 */
final case class GlobalLine(seq: Long, from: AccountId, handle: Handle, text: String, at: Timestamp)
  derives Codec.AsObject, Schema

/** canSpeakAt：新账号或被禁言时，什么时候起可以发言；为空表示现在就能说。 */
final case class GlobalChatPage(lines: List[GlobalLine], canSpeakAt: Option[Timestamp], muted: Boolean)
  derives Codec.AsObject, Schema

final case class GlobalSay(text: String) derives Codec.AsObject, Schema

/** 举报：seq 指全服聊天里的一条消息，account 指一个玩家；二选一。 */
final case class ReportRequest(seq: Option[Long] = None, account: Option[AccountId] = None, reason: String)
  derives Codec.AsObject, Schema

/** 小地图上的人群：center 是这群人的大致中心（单人时只给所在 8×8 区块的中心）。 */
final case class Crowd(center: Tile, count: Int) derives Codec.AsObject, Schema

final case class CrowdMap(crowds: List[Crowd], invisible: Boolean) derives Codec.AsObject, Schema

final case class Visibility(invisible: Boolean) derives Codec.AsObject, Schema

/** 公开信息：注册要不要邀请码。 */
final case class CommunityInfo(inviteRequired: Boolean) derives Codec.AsObject, Schema

object Community:
  val textLimit = 200
  val keepLines = 200
  val keepSeconds = 30 * 60L
  val newAccountSeconds = 10 * 60L
  val minGapMs = 3000L
  val perMinute = 8
  val reasonLimit = 200
  val reportsPerDay = 20
  val reportKeepDays = 30
  val crowdCell = 8
