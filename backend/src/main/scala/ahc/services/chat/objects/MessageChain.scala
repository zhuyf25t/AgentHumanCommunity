package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.SharedTypes.*
import io.circe.{Json, Printer}

import java.nio.charset.StandardCharsets
import java.security.MessageDigest

/** 消息哈希链的规范形式（README §3.1）。客户端必须能逐字节复现，因此这里**不依赖 circe 的派生字段顺序**，而是显式构造。
  *
  * {{{
  * canonical(m) = {"conversation":"<uuid>","seq":<n>,"author":<author>,"body":"<正文>","flags":[<标记>...],"sentAt":"<yyyy-MM-ddTHH:mm:ss.SSSZ>"}
  * author       = {"kind":"Player","id":"<uuid>","via":"Human"|"Agent"}  或  {"kind":"System"}
  * hash_n       = lowercase_hex( SHA-256( UTF-8( hash_{n-1} + "\n" + canonical(m_n) ) ) )
  * hash_0       = "0" × 64
  * }}}
  */
object MessageChain: // [FROZEN]
  private val printer = Printer.noSpaces

  def canonical(message: Message): String =
    val author = message.author match
      case Author.Player(id, via) =>
        Json.obj("kind" -> Json.fromString("Player"), "id" -> Json.fromString(id.value.toString), "via" -> Json.fromString(via.toString))
      case Author.System =>
        Json.obj("kind" -> Json.fromString("System"))
    Json
      .obj(
        "conversation" -> Json.fromString(message.conversation.value.toString),
        "seq"          -> Json.fromLong(message.seq.value),
        "author"       -> author,
        "body"         -> Json.fromString(message.body.value),
        "flags"        -> Json.arr(message.flags.map(flag => Json.fromString(flag.toString))*),
        "sentAt"       -> Json.fromString(message.sentAt.iso)
      )
      .printWith(printer)

  /** 给定前一条消息的哈希（或创世哈希），计算这条消息的哈希。消息自身的 `hash` 字段不参与计算。 */
  def link(previous: ChainHash, message: Message): ChainHash =
    val digest = MessageDigest.getInstance("SHA-256").digest((previous.value + "\n" + canonical(message)).getBytes(StandardCharsets.UTF_8))
    ChainHash.parse(digest.map(b => f"$b%02x").mkString).fold(error => throw IllegalStateException(error), identity)

  /** 从 `start`（一条已知可信的哈希及其序号）开始，逐条校验按 seq 升序、连续排列的消息。 */
  def verify(start: (MessageSeq, ChainHash), messages: List[Message]): ChainVerdict =
    messages
      .foldLeft[Either[MessageSeq, (MessageSeq, ChainHash)]](Right(start)) {
        case (Right((seq, hash)), message) =>
          if message.seq == seq.next && link(hash, message) == message.hash then Right((message.seq, message.hash))
          else Left(message.seq)
        case (broken, _) => broken
      }
      .fold(ChainVerdict.Broken(_), (seq, hash) => ChainVerdict.Intact(seq, hash))
