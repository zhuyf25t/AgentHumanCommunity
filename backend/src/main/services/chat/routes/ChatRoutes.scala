package services.chat.routes

import services.chat.api.*
import services.chat.objects.*
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import sttp.model.StatusCode
import sttp.tapir.*

object ChatRoutes:
  private def send: ApiRoute =
    ApiRoute.secured[SendRequest, Message, SendMessage](
      endpoint.post.in("api" / "v1" / "chat" / "send")
        .in(JsonConventions.jsonBody[SendRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Message])
        .tag("chat").summary("发送一条会话消息"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      SendMessage(actor, request.conversation, request.body, request.key)
    }

  private def getHistory: ApiRoute =
    ApiRoute.secured[(ConversationId, Option[MessageSeq], Option[Int]), List[Message], GetHistoryMessage](
      endpoint.get.in("api" / "v1" / "chat" / "history")
        .in(query[ConversationId]("conversation"))
        .in(query[Option[MessageSeq]]("before"))
        .in(query[Option[Int]]("limit").validateOption(Validator.min(1).and(Validator.max(Message.historyLimit))))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.boundedListBody[Message](Message.historyLimit))
        .tag("chat").summary("向前翻阅本人可见的会话历史"),
      Access.Human, Execution.Read, web = true
    ) { (actor, request) =>
      GetHistoryMessage(actor, request._1, request._2, request._3.getOrElse(20))
    }

  private def markRead: ApiRoute =
    ApiRoute.secured[ReadRequest, Unit, MarkReadMessage](
      endpoint.post.in("api" / "v1" / "chat" / "read")
        .in(JsonConventions.jsonBody[ReadRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("chat").summary("推进本人的已读位置"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      MarkReadMessage(actor, request.conversation, request.upTo)
    }

  private def getInbox: ApiRoute =
    ApiRoute.secured[Unit, List[InboxEntry], GetInboxMessage](
      endpoint.get.in("api" / "v1" / "chat" / "inbox")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[List[InboxEntry]])
        .tag("chat").summary("列出可读会话和本人未读数"),
      Access.Human, Execution.Read, web = true
    ) { (actor, _) =>
      GetInboxMessage(actor.account.id)
    }

  private def clearHistory: ApiRoute =
    ApiRoute.secured[ClearRequest, ClearResult, ClearHistoryMessage](
      endpoint.post.in("api" / "v1" / "chat" / "clear")
        .in(JsonConventions.jsonBody[ClearRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[ClearResult])
        .tag("chat").summary("仅对本人清空到指定位置"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      ClearHistoryMessage(actor, request.conversation, request.upTo)
    }

  val apiMessages: List[ApiRoute] = List(
    send, getHistory, markRead, getInbox,
    clearHistory
  )
