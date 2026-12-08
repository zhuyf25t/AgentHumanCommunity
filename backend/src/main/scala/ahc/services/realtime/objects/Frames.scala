package ahc.services.realtime.objects

import ahc.services.agent.objects.{AskId, OwnerAsk}
import ahc.services.chat.objects.ChatEvent
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.social.objects.SocialEvent
import ahc.services.world.objects.{AgentGate, AvatarView, Facing, Tile, SelfStatus, WorldEvent, WorldInfo}
import ahc.shared.JsonConventions.given
import io.circe.derivation.{ConfiguredCodec, ConfiguredEnumCodec}
import sttp.tapir.Schema

/** EventBus 中流动的唯一类型：三个模块事件的和（README §7.8）。 */
enum Event derives ConfiguredCodec, Schema: // [FROZEN]
  case World(event: WorldEvent)
  case Social(event: SocialEvent)
  case Chat(event: ChatEvent)
  case AskPosted(ask: OwnerAsk)
  case AskClosed(id: AskId)

/** 浏览器标签页在世界中的身份（README §2.2）。 */
enum TabRole derives ConfiguredEnumCodec: // [FROZEN]
  case Pilot    // 托管设置为 Human 时操控角色的那一个标签页
  case Monitor  // 托管设置为 Agent 时：镜头跟随，可聊天，不能移动
  case Occupied // 托管设置为 Human 且另一个标签页正在操控

object TabRole:
  given Schema[TabRole] = Schema.derivedEnumeration[TabRole].defaultStringBased

/** 浏览器 → 服务器。存活由服务器发出的 WebSocket 协议层 Ping 判定（浏览器自动回 Pong，不受后台计时器节流影响），
  * 因此没有应用层的 Ping 帧。
  */
enum ClientFrame derives ConfiguredCodec, Schema: // [FROZEN]
  case Walk(dir: Facing, seq: Option[Long] = None) // Pilot 请求沿四方向走一格；seq 每步递增，用于配对确认与回滚（066）
  case TakeOver       // Occupied 标签页请求接管

/** 服务器 → 浏览器。 */
enum ServerFrame derives ConfiguredCodec, Schema: // [FROZEN]
  case Welcome(role: TabRole, info: WorldInfo, gate: AgentGate)
  case Roster(avatars: List[AvatarView])  // 视野内角色，10Hz
  case Gone(account: AccountId)           // 离开视野或离开世界
  case Correction(tile: Tile, seq: Option[Long] = None) // 回滚到此：序号 ≤ seq 的 Walk 都已处理完，之后发出的输入在此重放
  case Status(self: SelfStatus, ack: Option[Long] = None) // 自己在世界中时：MP/HP/冷却/位置变化；ack = 刚接受的 Walk 序号
  case GateChanged(gate: AgentGate)       // 三个在场条件任一变化
  case RoleChanged(role: TabRole)         // 被接管、托管切换
  case Relay(event: Event)                // 与自己相关的领域事件
