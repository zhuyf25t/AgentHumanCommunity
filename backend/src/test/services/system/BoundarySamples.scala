package services.system

import io.circe.{Json, JsonObject}
import io.circe.parser.parse
import io.circe.syntax.*
import services.agent.objects.AgentSettings
import services.system.routes.{Access, GatePolicy}

/** Independent wire examples. Keep the keys here independent of the router so a missing
  * registration, an added request or a widened access policy cannot silently pass.
  */
private[system] object BoundarySamples:
  val public = Set("Register", "Login", "Logout", "PairAgent", "GetWorldInfo", "GetCommunityInfo", "GetTools", "GetLanInfo")
  private val owner = Set(
    "IssuePairingCode", "RevokeAgent", "GetAgentLink", "Teleport", "MoveTo", "Repel", "SetDelegation",
    "PutCard", "BrowseDirectory", "Send", "GetHistory", "MarkRead", "GetInbox", "ClearHistory",
    "SaveAsGroup", "RespondGroup", "InviteGroup", "LeaveGroup", "GetRequests", "DismissMissed",
    "InviteCircle", "Acquaint", "Promote", "RespondFriend", "RemoveFriend", "Block", "Unblock",
    "CreateCircle", "RespondCircle", "JoinCircle", "LeaveCircle", "RenameCircle", "SetOpenness",
    "GetNearbyCircles", "GetAsks", "AnswerAsk", "PutSettings", "GetProposals", "DecideProposal",
    "GetGlobalChat", "SayGlobal", "Report", "GetCrowds", "SetVisibility"
  )
  private val agent = Set("Wait", "Look", "Act", "GetAgentHistory")
  private val ungated = Set("GetMe", "GetGate", "GetSettings", "ProposeCard", "ListSkins")
  private val gated = Set("GetCard", "GetRelations", "GetAtlas", "EnterWorld", "LeaveWorld", "UsePortal", "ChangeSkin")
  val spatial = Set("EnterWorld", "LeaveWorld", "UsePortal", "MoveTo", "Teleport", "Repel")
  val policies: Map[String, Access] =
    public.map(_ -> Access.Public).toMap ++
      owner.map(_ -> Access.Human) ++
      agent.map(_ -> Access.Agent(GatePolicy.RequireOpen)) ++
      ungated.map(_ -> Access.Actor(GatePolicy.AllowPaused)) ++
      gated.map(_ -> Access.Actor(GatePolicy.RequireOpen)) +
      ("GetOwnCard" -> Access.Agent(GatePolicy.AllowPaused))

  val uuid = "9ff63ac4-f2bf-4db2-9cc3-1f65e50490ee"
  val stale = "0" * 32
  private val face = """{"displayName":"Review","skinId":"default","bio":"Profile","tags":[]}"""
  val acquaintance = s"""{"to":"$uuid","key":"$uuid","opening":"Hello"}"""
  val action = s"""{"action":{"kind":"Body","mode":{"kind":"Idle"},"expected":"$stale"}}"""
  val history = s"?conversation=$uuid&limit=5"
  val query = Map("GetHistory" -> history, "GetAgentHistory" -> history, "Wait" -> "?after=0&timeout=0")

  // These IDs have the correct wire representation and no corresponding rows.
  // A domain rejection is distinct from a body decoding error or an access denial.
  val bodies: Map[String, String] = Map(
    "Register" -> """{"email":"signup@example.test","handle":"signup","password":"sample-only"}""",
    "Login" -> """{"email":"signup@example.test","password":"sample-only"}""",
    "PairAgent" -> """{"code":"ABCD2345"}""",
    "EnterWorld" -> s"""{"zoneId":"auditorium","expected":"$stale"}""",
    "LeaveWorld" -> s"""{"expected":"$stale"}""",
    "UsePortal" -> s"""{"entrance":{"x":50,"y":43},"expected":"$stale"}""",
    "Teleport" -> s"""{"target":{"x":50,"y":44},"expected":"$stale"}""",
    "MoveTo" -> s"""{"target":{"x":51,"y":44},"expected":"$stale"}""",
    "Repel" -> s"""{"target":"$uuid","expected":"$stale"}""",
    "SetDelegation" -> s"""{"choice":"Human","expected":"$stale"}""",
    "PutCard" -> s"""{"before":$face,"after":${face.replace("Review","Preview")}}""",
    "ChangeSkin" -> """{"expected":"default","skinId":"student"}""",
    "Send" -> s"""{"conversation":"$uuid","body":"Hello","key":"$uuid"}""",
    "MarkRead" -> s"""{"conversation":"$uuid","upTo":1}""",
    "ClearHistory" -> s"""{"conversation":"$uuid","upTo":1}""",
    "SaveAsGroup" -> s"""{"circle":"$uuid","name":"Campus"}""",
    "RespondGroup" -> s"""{"group":"$uuid","accept":true}""",
    "InviteGroup" -> s"""{"group":"$uuid","to":"$uuid"}""",
    "LeaveGroup" -> s"""{"group":"$uuid"}""",
    "DismissMissed" -> s"""{"from":"$uuid","subject":{"kind":"Acquaint"}}""",
    "InviteCircle" -> s"""{"circle":"$uuid","to":"$uuid","key":"$uuid"}""",
    "Acquaint" -> acquaintance,
    "Promote" -> s"""{"to":"$uuid"}""",
    "RespondFriend" -> s"""{"from":"$uuid","subject":{"kind":"Promote"},"accept":true}""",
    "RemoveFriend" -> s"""{"other":"$uuid"}""",
    "Block" -> s"""{"other":"$uuid"}""",
    "Unblock" -> s"""{"other":"$uuid"}""",
    "CreateCircle" -> s"""{"name":"Campus","key":"$uuid"}""",
    "RespondCircle" -> s"""{"circle":"$uuid","accept":true}""",
    "JoinCircle" -> s"""{"circle":"$uuid"}""",
    "LeaveCircle" -> s"""{"circle":"$uuid"}""",
    "RenameCircle" -> s"""{"circle":"$uuid","name":"Library"}""",
    "SetOpenness" -> s"""{"circle":"$uuid","openness":"Open"}""",
    "Act" -> action,
    "AnswerAsk" -> s"""{"ask":"$uuid","choice":0}""",
    "PutSettings" -> AgentSettings.recommended.asJson.noSpaces,
    "ProposeCard" -> """{"patch":{"bio":{"before":"Old","after":"New"}},"note":"Review"}""",
    "DecideProposal" -> s"""{"id":"$uuid","accept":true}""",
    "SayGlobal" -> """{"text":"Good morning"}""",
    "Report" -> s"""{"account":"$uuid","reason":"Review"}""",
    "SetVisibility" -> """{"invisible":true}"""
  )

  /** Mutate exactly one object at a time, including objects below action, subject and patch. */
  def corruptions(body: String): List[String] =
    def changes(obj: JsonObject): List[Json] =
      val direct = List("actor", "kind", "unexpected").filterNot(obj.contains).map { key =>
        Json.fromJsonObject(obj.add(key, Json.fromString("untrusted")))
      }
      direct ++ obj.toList.flatMap { (key, child) =>
        child.asObject.toList.flatMap(changes).map(value => Json.fromJsonObject(obj.add(key, value)))
      }
    val obj = parse(body).fold(throw _, identity).asObject.getOrElse(throw new IllegalArgumentException("object body"))
    changes(obj).map(_.noSpaces)
