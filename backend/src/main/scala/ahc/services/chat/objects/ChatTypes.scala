package ahc.services.chat.objects

import ahc.shared.JsonConventions
import io.circe.Codec
import sttp.tapir.{CodecFormat, Schema}

import java.util.UUID

/** chat 模块的 opaque 类型（README §7.6）。 */
object ChatTypes: // [FROZEN]

  opaque type ConversationId = UUID
  object ConversationId:
    def apply(value: UUID): ConversationId = value
    extension (id: ConversationId) def value: UUID = id
    given Codec[ConversationId]  = JsonConventions.uuidCodec(apply, _.value)
    given Schema[ConversationId] = Schema.schemaForUUID
    given sttp.tapir.Codec[String, ConversationId, CodecFormat.TextPlain] = sttp.tapir.Codec.uuid

  /** 会话内的消息序号，从 1 开始；0 表示"创世"（还没有消息）。(ConversationId, MessageSeq) 唯一标识一条消息。 */
  opaque type MessageSeq = Long
  object MessageSeq:
    val genesis: MessageSeq = 0L
    def apply(value: Long): MessageSeq = value
    extension (seq: MessageSeq)
      def value: Long        = seq
      def next: MessageSeq   = seq + 1
    given Codec[MessageSeq]  = JsonConventions.longCodec(v => Either.cond(v >= 0, v, s"序号不能为负：$v"), _.value)
    given Schema[MessageSeq] = Schema.schemaForLong
    given sttp.tapir.Codec[String, MessageSeq, CodecFormat.TextPlain] = sttp.tapir.Codec.long
    given Ordering[MessageSeq] = Ordering.Long

  /** 消息正文：1–500 字。解码时去除控制字符（保留换行）、零宽字符与孤立代理项。 */
  opaque type MessageBody = String
  object MessageBody:
    private val stripped = "[\\p{Cc}&&[^\\n]]|[\\u200B-\\u200F\\u2060-\\u2064\\uFEFF]|\\p{Cs}".r
    def parse(raw: String): Either[String, MessageBody] =
      val clean = stripped.replaceAllIn(raw, "").trim
      val length = clean.codePointCount(0, clean.length)
      Either.cond(length >= 1 && length <= 500, clean, "消息须为 1–500 字")
    extension (body: MessageBody) def value: String = body
    given Codec[MessageBody]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[MessageBody] = Schema.schemaForString

  /** SHA-256 的 64 位小写十六进制（README §3.1）。 */
  opaque type ChainHash = String
  object ChainHash:
    val genesis: ChainHash = "0" * 64
    private val pattern    = "^[0-9a-f]{64}$".r
    def parse(raw: String): Either[String, ChainHash] =
      Either.cond(pattern.matches(raw), raw, "哈希须为 64 位小写十六进制")
    extension (hash: ChainHash) def value: String = hash
    given Codec[ChainHash]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[ChainHash] = Schema.schemaForString
