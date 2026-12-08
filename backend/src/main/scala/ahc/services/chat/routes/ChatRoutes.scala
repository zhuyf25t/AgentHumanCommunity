package ahc.services.chat.routes

import ahc.infrastructure.Auth
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.{ChainVerdict, ClearRequest, ClearResult, InboxEntry, Message, ReadRequest, SendRequest}
import ahc.services.chat.objects.ChatTypes.*
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, CommandError}
import cats.effect.IO
import sttp.model.StatusCode
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

/** 会话与消息接口（README §8.5）。 */
object ChatRoutes:

  private val chat = endpoint
    .in("api" / "v1" / "chat")
    .securityIn(Auth.credentials)
    .errorOut(CommandError.output)
    .errorOutVariantPrepend[CommandError](
      oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
    )
    .tag("chat")

  private given Codec[String, ChainHash, CodecFormat.TextPlain] =
    Codec.string.mapDecode(raw => DecodeResult.fromEitherString(raw, ChainHash.parse(raw)))(_.value)

  val conversationInput = query[ConversationId]("conversation")
  val beforeInput = query[Option[MessageSeq]]("before")
  val limitInput = query[Int]("limit").default(20)
  val fromSeqInput = query[Option[MessageSeq]]("fromSeq")
  val fromHashInput = query[Option[ChainHash]]("fromHash")

  val send = chat.post.in("send")
    .in(jsonBody[SendRequest])
    .out(jsonBody[Message])
    .summary("发送会话消息")
    .description(AgentText.csrf + "你须在世界中且有会话发言权限。若是圈聊，你须是尚未消散的圈的成员，并位于圈内。新消息消耗 1 MP。重试同一条消息沿用原幂等键，重放免费。作者标签由凭证决定。" + AgentText.othersText)

  val history = chat.get.in("history")
    .in(conversationInput).in(beforeInput).in(limitInput)
    .out(jsonBody[List[Message]])
    .summary("读取会话历史")
    .description("你须拥有会话的阅读权限。消息按序号倒序返回。省略 before 从最新消息开始，翻页时传上一页的最小序号。limit 为 1 至 50，默认 20。" + AgentText.freeQuery + AgentText.othersText)

  val read = chat.post.in("read")
    .in(jsonBody[ReadRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("标记会话已读")
    .description(AgentText.csrf + "你须拥有会话的阅读权限。用非负的 upTo 免费推进你的已读位置，最多推进至会话的最新消息。成功返回 204。")

  val verify = chat.get.in("verify")
    .in(conversationInput).in(fromSeqInput).in(fromHashInput)
    .out(jsonBody[ChainVerdict])
    .summary("校验会话消息链")
    .description("你须拥有会话的阅读权限。省略 fromSeq 和 fromHash 会从创世开始校验，也可同时传入你已保存的序号与哈希来校验其后的消息。" + AgentText.freeQuery)

  val inbox = chat.get.in("inbox")
    .out(jsonBody[List[InboxEntry]])
    .summary("读取会话收件箱")
    .description("列出你能读取的会话，按最后一条消息的发送时间倒序排列，空会话排在末尾。未读数也计入你自己发送的消息。" + AgentText.freeQuery + AgentText.othersText)

  val clear = chat.post.in("clear")
    .in(jsonBody[ClearRequest])
    .out(jsonBody[ClearResult])
    .summary("清空聊天记录（仅自己）")
    .description(AgentText.csrf + "你须拥有会话的阅读权限。把序号不超过 upTo 的消息从你自己的历史与收件箱中隐去，并标记为已读；其他成员看到的记录和消息链都不变。只前进不后退，免费。清空点之后没有新消息的会话不再出现在收件箱里。")

  val endpoints: List[AnyEndpoint] = List(send, history, read, verify, inbox, clear)

  def serverEndpoints(auth: Auth, api: ChatApi): List[ServerEndpoint[Any, IO]] = List(
    inbox.serverSecurityLogic(auth.authenticate).serverLogicSuccess(actor => _ => api.inbox(actor)),
    send.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.send(actor, request)),
    history.serverSecurityLogic(auth.authenticate).serverLogic { actor => (conversation, before, limit) =>
      api.history(actor, conversation, before, limit)
    },
    read.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.markRead(actor, request)),
    clear.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.clear(actor, request)),
    verify.serverSecurityLogic(auth.authenticate).serverLogic { actor => (conversation, fromSeq, fromHash) =>
      (fromSeq, fromHash) match
        case (None, None) => api.verify(actor, conversation, None)
        case (Some(seq), Some(hash)) => api.verify(actor, conversation, Some((seq, hash)))
        case _ =>
          val missing = if fromSeq.isEmpty then "fromSeq" else "fromHash"
          IO.pure(Left(CommandError.Invalid(missing, "fromSeq 与 fromHash 须同时提供或同时省略。")))
    }
  )
