package ahc.services.agent.objects

import ahc.services.chat.objects.ChatTypes.{MessageBody, MessageSeq}
import ahc.services.chat.objects.RiskFlag
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.Handle
import ahc.services.profile.objects.{CampusTitle, CampusTypes, Grade}
import ahc.services.profile.objects.ProfileTypes.{CardBio, DisplayName, InterestTag}
import ahc.services.social.objects.SocialTypes.ChannelName
import ahc.services.world.objects.{BodyMode, ShortRef, Tile}
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import io.circe.Codec
import io.circe.derivation.{ConfiguredCodec, ConfiguredEnumCodec}
import sttp.tapir.Schema

enum Dir8 derives ConfiguredEnumCodec:
  case N, NE, E, SE, S, SW, W, NW, Here
object Dir8:
  given Schema[Dir8] = Schema.derivedEnumeration[Dir8].defaultStringBased
  def between(from: Tile, to: Tile): Dir8 =
    if from == to then Here
    else
      val angle = math.atan2(to.x.toDouble - from.x, from.y.toDouble - to.y)
      values(Math.floorMod(math.round(angle / (math.Pi / 4)).toInt, 8))

enum Tie derives ConfiguredEnumCodec:
  case Stranger, Pending, TempFriend, Friend, Blocked
object Tie:
  given Schema[Tie] = Schema.derivedEnumeration[Tie].defaultStringBased

enum CircleStage derives ConfiguredEnumCodec:
  case Proposed, Forming, Open, Closed
object CircleStage:
  given Schema[CircleStage] = Schema.derivedEnumeration[CircleStage].defaultStringBased

enum InviteKind derives ConfiguredEnumCodec:
  case Acquaint, Promote, ToCircle, ToGroup
object InviteKind:
  given Schema[InviteKind] = Schema.derivedEnumeration[InviteKind].defaultStringBased

final case class MeBrief(tile: Tile, place: Option[String], mp: Int, hp: Option[Int],
                         cooldownSec: Option[Int], body: BodyMode, inCircle: Option[ShortRef]) derives Codec.AsObject, Schema
final case class NearbyBrief(handle: Handle, name: DisplayName, via: ActorKind, dist: Int, dir: Dir8,
                             tie: Tie, bio: CardBio, tags: List[InterestTag],
                             // D-068：对方主动公开的校园身份，给 Agent 找话题用。
                             title: Option[CampusTitle] = None, college: Option[CampusTypes.College] = None,
                             grade: Option[Grade] = None) derives Codec.AsObject, Schema
final case class CircleBrief(ref: ShortRef, name: ChannelName, stage: CircleStage, members: Int,
                             dist: Int, dir: Dir8, mine: Boolean) derives Codec.AsObject, Schema
enum ChatPlace derives ConfiguredCodec, Schema:
  case Dm(handle: Handle)
  case InCircle(name: ChannelName)
  case InGroup(name: ChannelName)
final case class Line(seq: MessageSeq, from: Option[Handle], via: Option[ActorKind],
                      text: MessageBody, flags: List[RiskFlag]) derives Codec.AsObject, Schema
final case class ChatBrief(ref: ShortRef, place: ChatPlace, unread: Int, lines: List[Line]) derives Codec.AsObject, Schema
final case class InviteBrief(kind: InviteKind, from: Handle, target: Option[ShortRef], expiresInSec: Option[Int])
    derives Codec.AsObject, Schema
final case class AgentView(me: MeBrief, nearby: List[NearbyBrief], circles: List[CircleBrief],
                           invites: List[InviteBrief], chats: List[ChatBrief]) derives Codec.AsObject, Schema

enum AgentEvent derives ConfiguredCodec, Schema:
  case Approached(handle: Handle)
  case Left(handle: Handle)
  case Invited(invite: InviteBrief)
  case Said(ref: ShortRef, place: ChatPlace, line: Line)
  case Digest(ref: ShortRef, place: ChatPlace, lines: List[Line], skipped: Int)
  case CircleChanged(ref: ShortRef, name: ChannelName, stage: Option[CircleStage])
  case Hit(by: Handle, hp: Int, knockedOut: Boolean)
  case BodyDone(reason: String)
  case Answered(ask: ShortRef, choice: Int)
final case class EventEnvelope(seq: Long, at: Timestamp, event: AgentEvent) derives Codec.AsObject, Schema
final case class AgentDigest(cursor: Long, gap: Boolean, events: List[EventEnvelope], view: AgentView)
    derives Codec.AsObject, Schema

enum AgentAction derives ConfiguredCodec, Schema:
  case Say(to: String, text: MessageBody, key: IdempotencyKey)
  case Greet(to: Handle, key: IdempotencyKey, opening: Option[MessageBody] = None) // M6.2：opening 在对方接受后成为私聊第一条
  case Answer(to: String, accept: Boolean)
  case Promote(to: Handle)
  case DrawCircle(name: ChannelName, key: IdempotencyKey)
  case Join(circle: ShortRef)
  case Leave(circle: ShortRef)
  case Body(mode: BodyMode)
  case Read(ref: ShortRef)
  case Ask(question: String, options: List[String])
  case InviteTo(to: Handle, circle: ShortRef)
  case Block(to: Handle, reason: String) // M6.2：遇到骚扰时自我保护；服务器随即给主人发一条通知（请示卡片）
