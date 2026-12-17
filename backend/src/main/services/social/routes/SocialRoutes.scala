package services.social.routes

import services.social.api.*
import services.social.objects.*
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import sttp.model.StatusCode
import sttp.tapir.*

object SocialRoutes:
  private def saveAsGroup: ApiRoute =
    ApiRoute.secured[SaveAsGroupRequest, Group, SaveAsGroupMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "save-as-group")
        .in(JsonConventions.jsonBody[SaveAsGroupRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Group])
        .tag("social").summary("黄圈创建者发起永久群表决"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      SaveAsGroupMessage(actor, request.circle, request.name)
    }

  private def respondGroup: ApiRoute =
    ApiRoute.secured[GroupRespondRequest, Group, RespondGroupMessage](
      endpoint.post.in("api" / "v1" / "social" / "group" / "respond")
        .in(JsonConventions.jsonBody[GroupRespondRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Group])
        .tag("social").summary("本人投票或回应入群邀请"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      RespondGroupMessage(actor, request.group, request.accept)
    }

  private def inviteGroup: ApiRoute =
    ApiRoute.secured[GroupInviteRequest, Invitation, InviteGroupMessage](
      endpoint.post.in("api" / "v1" / "social" / "group" / "invite")
        .in(JsonConventions.jsonBody[GroupInviteRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Invitation])
        .tag("social").summary("群主邀请自己的永久好友"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      InviteGroupMessage(actor, request.group, request.to)
    }

  private def leaveGroup: ApiRoute =
    ApiRoute.secured[GroupRequest, Unit, LeaveGroupMessage](
      endpoint.post.in("api" / "v1" / "social" / "group" / "leave")
        .in(JsonConventions.jsonBody[GroupRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("social").summary("退出永久群或删除本人的留档"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      LeaveGroupMessage(actor, request.group)
    }

  private def getRequests: ApiRoute =
    ApiRoute.secured[Unit, Requests, GetRequestsMessage](
      endpoint.get.in("api" / "v1" / "social" / "requests")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Requests])
        .tag("social").summary("整理并读取本人请求箱"),
      Access.Human, Execution.Write, web = true
    ) { (actor, _) =>
      GetRequestsMessage(actor)
    }

  private def dismissMissed: ApiRoute =
    ApiRoute.secured[DismissMissedRequest, Unit, DismissMissedMessage](
      endpoint.post.in("api" / "v1" / "social" / "requests" / "dismiss-missed")
        .in(JsonConventions.jsonBody[DismissMissedRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("social").summary("移除指定来源的错过记录"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      DismissMissedMessage(actor, request.from, request.subject)
    }

  private def inviteCircle: ApiRoute =
    ApiRoute.secured[CircleInviteRequest, Invitation, InviteCircleMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "invite")
        .in(JsonConventions.jsonBody[CircleInviteRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Invitation])
        .tag("social").summary("邀请视野中的玩家入圈"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      InviteCircleMessage(actor, request.circle, request.to, request.key)
    }

  private def getRelations: ApiRoute =
    ApiRoute.secured[Unit, Relations, GetRelationsMessage](
      endpoint.get.in("api" / "v1" / "social" / "relations")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Relations])
        .tag("social").summary("读取本人的关系与邀请"),
      Access.Actor(GatePolicy.RequireOpen), Execution.Read, web = true
    ) { (actor, _) =>
      GetRelationsMessage(actor.account.id)
    }

  private def acquaint: ApiRoute =
    ApiRoute.secured[AcquaintRequest, Invitation, AcquaintMessage](
      endpoint.post.in("api" / "v1" / "social" / "friend" / "acquaint")
        .in(JsonConventions.jsonBody[AcquaintRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Invitation])
        .tag("social").summary("向附近玩家搭话"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      AcquaintMessage(actor, request.to, request.key, request.opening)
    }

  private def promote: ApiRoute =
    ApiRoute.secured[PromoteRequest, Invitation, PromoteMessage](
      endpoint.post.in("api" / "v1" / "social" / "friend" / "promote")
        .in(JsonConventions.jsonBody[PromoteRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Invitation])
        .tag("social").summary("本人发起永久好友升级"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      PromoteMessage(actor, request.to)
    }

  private def respondFriend: ApiRoute =
    ApiRoute.secured[RespondRequest, Relations, RespondFriendMessage](
      endpoint.post.in("api" / "v1" / "social" / "friend" / "respond")
        .in(JsonConventions.jsonBody[RespondRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Relations])
        .tag("social").summary("接受或拒绝好友请求"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      RespondFriendMessage(actor, request.from, request.subject, request.accept)
    }

  private def removeFriend: ApiRoute =
    ApiRoute.secured[OtherRequest, Unit, RemoveFriendMessage](
      endpoint.post.in("api" / "v1" / "social" / "friend" / "remove")
        .in(JsonConventions.jsonBody[OtherRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("social").summary("本人删除好友关系"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      RemoveFriendMessage(actor, request.other)
    }

  private def block: ApiRoute =
    ApiRoute.secured[OtherRequest, Unit, BlockMessage](
      endpoint.post.in("api" / "v1" / "social" / "block")
        .in(JsonConventions.jsonBody[OtherRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("social").summary("屏蔽玩家并撤回双方请求"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      BlockMessage(actor, request.other)
    }

  private def unblock: ApiRoute =
    ApiRoute.secured[OtherRequest, Unit, UnblockMessage](
      endpoint.post.in("api" / "v1" / "social" / "unblock")
        .in(JsonConventions.jsonBody[OtherRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("social").summary("本人解除单向屏蔽"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      UnblockMessage(actor, request.other)
    }

  private def createCircle: ApiRoute =
    ApiRoute.secured[CircleCreateRequest, Circle, CreateCircleMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "create")
        .in(JsonConventions.jsonBody[CircleCreateRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Circle])
        .tag("social").summary("在脚下画圈并邀请在场玩家"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      CreateCircleMessage(actor, request.name, request.key)
    }

  private def respondCircle: ApiRoute =
    ApiRoute.secured[CircleRespondRequest, Circle, RespondCircleMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "respond")
        .in(JsonConventions.jsonBody[CircleRespondRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Circle])
        .tag("social").summary("回应圈邀请并登记到场"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      RespondCircleMessage(actor, request.circle, request.accept)
    }

  private def joinCircle: ApiRoute =
    ApiRoute.secured[CircleRequest, Circle, JoinCircleMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "join")
        .in(JsonConventions.jsonBody[CircleRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Circle])
        .tag("social").summary("现场加入开放黄圈"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      JoinCircleMessage(actor, request.circle)
    }

  private def leaveCircle: ApiRoute =
    ApiRoute.secured[CircleRequest, Unit, LeaveCircleMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "leave")
        .in(JsonConventions.jsonBody[CircleRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("social").summary("退出圈并收回圈聊资格"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      LeaveCircleMessage(actor, request.circle)
    }

  private def renameCircle: ApiRoute =
    ApiRoute.secured[CircleRenameRequest, Circle, RenameCircleMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "rename")
        .in(JsonConventions.jsonBody[CircleRenameRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Circle])
        .tag("social").summary("创建者修改圈名"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      RenameCircleMessage(actor, request.circle, request.name)
    }

  private def setOpenness: ApiRoute =
    ApiRoute.secured[CircleOpennessRequest, Circle, SetOpennessMessage](
      endpoint.post.in("api" / "v1" / "social" / "circle" / "openness")
        .in(JsonConventions.jsonBody[CircleOpennessRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Circle])
        .tag("social").summary("调整黄圈开放状态"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      SetOpennessMessage(actor, request.circle, request.openness)
    }

  private def getNearbyCircles: ApiRoute =
    ApiRoute.secured[Unit, List[Circle], GetNearbyCirclesMessage](
      endpoint.get.in("api" / "v1" / "social" / "circle" / "nearby")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[List[Circle]])
        .tag("social").summary("按视野查询附近的圈"),
      Access.Human, Execution.Read, web = true
    ) { (actor, _) =>
      GetNearbyCirclesMessage(actor.account.id)
    }

  val apiMessages: List[ApiRoute] = List(
    saveAsGroup, respondGroup, inviteGroup, leaveGroup,
    getRequests, dismissMissed, inviteCircle, getRelations,
    acquaint, promote, respondFriend, removeFriend,
    block, unblock, createCircle, respondCircle,
    joinCircle, leaveCircle, renameCircle, setOpenness,
    getNearbyCircles
  )
