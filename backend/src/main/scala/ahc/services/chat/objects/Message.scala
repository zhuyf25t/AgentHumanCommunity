package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.social.objects.SocialTypes.*
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.*
import io.circe.Codec
import io.circe.derivation.{ConfiguredCodec, ConfiguredEnumCodec}
import sttp.tapir.Schema

enum ConversationKind derives ConfiguredCodec, Schema: // [FROZEN]
  case Direct                     // 好友私聊
  case InCircle(circle: CircleId) // 圈聊：发言需人在圈内
  case InGroup(group: GroupId)    // 群聊：随处可发言

/** 消息作者（README §2.7）。
  * `via` 是**发送这条消息的请求所用的凭证**：浏览器会话 → Human（橙色），AgentToken → Agent（紫粉色）。
  * 它不声称"是谁打的字"，而是声称"从哪条通道发出"；客户端无法自行声明。
  */
enum Author derives ConfiguredCodec, Schema: // [FROZEN]
  case Player(id: AccountId, via: ActorKind)
  case System // 关系变化记录（"某某加入了圈"），灰色

/** 写入时计算并保存，提示 Agent 这条消息可能是注入（README §13）。 */
enum RiskFlag derives ConfiguredEnumCodec: // [FROZEN]
  case InstructionLike, ContainsUrl, CredentialLike, CodeLike

object RiskFlag:
  given Schema[RiskFlag] = Schema.derivedEnumeration[RiskFlag].defaultStringBased

/** 消息。不存 prevHash：前一条消息的 hash 就是它（README §7.6）。 */
final case class Message( // [FROZEN]
    conversation: ConversationId,
    seq: MessageSeq,
    author: Author,
    body: MessageBody,
    flags: List[RiskFlag],
    sentAt: Timestamp,
    hash: ChainHash
) derives Codec.AsObject, Schema

/** 收件箱条目。未读数是派生数据，但需要索引支持，故由服务端给出（README §7.0 规则 5 的例外）。 */
final case class InboxEntry(conversation: ConversationId, channel: ConversationKind, unread: Int, last: Option[Message]) // [FROZEN]
    derives Codec.AsObject,
      Schema

/** 链校验结论（README §3.1）。空会话的结论是 `Intact(MessageSeq.genesis, ChainHash.genesis)`。 */
enum ChainVerdict derives ConfiguredCodec, Schema: // [FROZEN]
  case Intact(upTo: MessageSeq, hash: ChainHash)
  case Broken(at: MessageSeq)

enum AccessMode: // [FROZEN] 内部类型，不出现在 API 中
  case Read, Write

/** chat 模块发布到 EventBus 的事件（README §7.8）。 */
enum ChatEvent derives ConfiguredCodec, Schema: // [FROZEN]
  case Posted(message: Message, audience: List[AccountId])
