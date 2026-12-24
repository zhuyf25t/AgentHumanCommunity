import { AskAnswerRequestSchema } from '../../src/objects/agent/apiTypes/AskAnswerRequest'
import { CardProposalDecisionSchema } from '../../src/objects/agent/apiTypes/CardProposalDecision'
import { CardProposalRequestSchema } from '../../src/objects/agent/apiTypes/CardProposalRequest'
import { ChoiceIndexSchema } from '../../src/objects/agent/apiTypes/ChoiceIndex'
import { AskIdSchema } from '../../src/objects/agent/AskId'
import { CardProposalSchema } from '../../src/objects/agent/CardProposal'
import { CardProposalIdSchema } from '../../src/objects/agent/CardProposalId'
import { OwnerAskSchema } from '../../src/objects/agent/OwnerAsk'
import { AgentSettingsSchema, agentSettingsDefaults } from '../../src/objects/agent/AgentSettings'
import { AutoAcceptSchema } from '../../src/objects/agent/AutoAccept'
import { CircleRateSchema } from '../../src/objects/agent/CircleRate'
import { GreetRateSchema } from '../../src/objects/agent/GreetRate'
import { ReplyScopeSchema } from '../../src/objects/agent/ReplyScope'
import { ReportPolicySchema } from '../../src/objects/agent/ReportPolicy'
import { StoredAgentSettingsSchema } from '../../src/objects/agent/StoredAgentSettings'
import { ChatEventSchema } from '../../src/objects/chat/ChatEvent'
import { ConversationIdSchema } from '../../src/objects/chat/ConversationId'
import { MessageSeqSchema } from '../../src/objects/chat/MessageSeq'
import { ClearRequestSchema } from '../../src/objects/chat/apiTypes/ClearRequest'
import { ClearResultSchema } from '../../src/objects/chat/apiTypes/ClearResult'
import { InboxEntrySchema } from '../../src/objects/chat/apiTypes/InboxEntry'
import { ReadRequestSchema } from '../../src/objects/chat/apiTypes/ReadRequest'
import { SendRequestSchema } from '../../src/objects/chat/apiTypes/SendRequest'
import { ConversationKindSchema } from '../../src/objects/chat/ConversationKind'
import { AuthorSchema } from '../../src/objects/chat/Author'
import { MessageSchema } from '../../src/objects/chat/Message'
import { MessageBodySchema } from '../../src/objects/chat/MessageBody'
import { RiskFlagSchema } from '../../src/objects/chat/RiskFlag'
import { CrowdSchema } from '../../src/objects/community/Crowd'
import { CrowdMapSchema } from '../../src/objects/community/apiTypes/CrowdMap'
import { GlobalChatPageSchema } from '../../src/objects/community/apiTypes/GlobalChatPage'
import { GlobalTextByJSONSchema } from '../../src/objects/community/apiTypes/GlobalTextByJSON'
import { ReportRequestSchema } from '../../src/objects/community/apiTypes/ReportRequest'
import { GlobalLineIdSchema } from '../../src/objects/community/GlobalLineId'
import { GlobalLineSchema } from '../../src/objects/community/GlobalLine'
import { GlobalSpeechGateSchema } from '../../src/objects/community/GlobalSpeechGate'
import { GlobalTextSchema } from '../../src/objects/community/GlobalText'
import { AccountSchema } from '../../src/objects/identity/Account'
import { AccountIdSchema } from '../../src/objects/identity/AccountId'
import { ActorSchema } from '../../src/objects/identity/Actor'
import { ActorKindSchema } from '../../src/objects/identity/ActorKind'
import { EmailSchema } from '../../src/objects/identity/Email'
import { HandleSchema } from '../../src/objects/identity/Handle'
import { AgentLinkSchema } from '../../src/objects/identity/apiTypes/AgentLink'
import { LoginRequestSchema } from '../../src/objects/identity/apiTypes/LoginRequest'
import { PairingCodeIssuedSchema } from '../../src/objects/identity/apiTypes/PairingCodeIssued'
import { RegisterRequestSchema } from '../../src/objects/identity/apiTypes/RegisterRequest'
import { PasswordSchema } from '../../src/objects/identity/Password'
import { PairingCodeSchema } from '../../src/objects/identity/PairingCode'
import { CardFaceSchema } from '../../src/objects/profile/CardFace'
import { CardPatchSchema } from '../../src/objects/profile/CardPatch'
import { FieldChangeSchema } from '../../src/objects/profile/FieldChange'
import { PlayerCardSchema } from '../../src/objects/profile/PlayerCard'
import { CardFaceChangeSchema } from '../../src/objects/profile/apiTypes/CardFaceChange'
import { ChangeSkinRequestSchema } from '../../src/objects/profile/apiTypes/ChangeSkinRequest'
import { DirectoryPageSchema } from '../../src/objects/profile/apiTypes/DirectoryPage'
import { DirectorySearchTermSchema } from '../../src/objects/profile/apiTypes/DirectorySearchTerm'
import { CardAboutSchema } from '../../src/objects/profile/CardAbout'
import { CardBioSchema } from '../../src/objects/profile/CardBio'
import { DisplayNameSchema } from '../../src/objects/profile/DisplayName'
import { InterestTagSchema } from '../../src/objects/profile/InterestTag'
import { SkinSchema } from '../../src/objects/profile/Skin'
import { SkinIdSchema } from '../../src/objects/profile/SkinId'
import { EventSchema } from '../../src/objects/realtime/Event'
import { PilotLeaseIdSchema } from '../../src/objects/realtime/PilotLeaseId'
import { TabRoleSchema } from '../../src/objects/realtime/TabRole'
import { ClientFrameSchema } from '../../src/objects/realtime/apiTypes/ClientFrame'
import { ServerFrameSchema } from '../../src/objects/realtime/apiTypes/ServerFrame'
import { ChannelNameSchema } from '../../src/objects/social/ChannelName'
import { SocialEventSchema } from '../../src/objects/social/SocialEvent'
import { RelationsSchema } from '../../src/objects/social/apiTypes/Relations'
import { CircleCreateRequestSchema } from '../../src/objects/social/apiTypes/CircleCreateRequest'
import { CircleRenameRequestSchema } from '../../src/objects/social/apiTypes/CircleRenameRequest'
import { CircleMembershipRequestSchema } from '../../src/objects/social/apiTypes/CircleMembershipRequest'
import { AcquaintRequestSchema } from '../../src/objects/social/apiTypes/AcquaintRequest'
import { OtherRequestSchema } from '../../src/objects/social/apiTypes/OtherRequest'
import { PromoteRequestSchema } from '../../src/objects/social/apiTypes/PromoteRequest'
import { RespondRequestSchema } from '../../src/objects/social/apiTypes/RespondRequest'
import { GroupInviteRequestSchema } from '../../src/objects/social/apiTypes/GroupInviteRequest'
import { LeaveGroupRequestSchema } from '../../src/objects/social/apiTypes/LeaveGroupRequest'
import { GroupRespondRequestSchema } from '../../src/objects/social/apiTypes/GroupRespondRequest'
import { SaveAsGroupRequestSchema } from '../../src/objects/social/apiTypes/SaveAsGroupRequest'
import { DismissMissedRequestSchema } from '../../src/objects/social/apiTypes/DismissMissedRequest'
import { MissedRequestSchema } from '../../src/objects/social/apiTypes/MissedRequest'
import { RequestsSchema } from '../../src/objects/social/apiTypes/Requests'
import { CircleSchema } from '../../src/objects/social/Circle'
import { CircleIdSchema } from '../../src/objects/social/CircleId'
import { CirclePhaseSchema } from '../../src/objects/social/CirclePhase'
import { FriendTierSchema } from '../../src/objects/social/FriendTier'
import { FriendshipSchema } from '../../src/objects/social/Friendship'
import { PromoteProgressSchema } from '../../src/objects/social/PromoteProgress'
import { GroupSchema } from '../../src/objects/social/Group'
import { GroupIdSchema } from '../../src/objects/social/GroupId'
import { GroupPhaseSchema } from '../../src/objects/social/GroupPhase'
import { FriendInvitationSubjectSchema } from '../../src/objects/social/FriendInvitationSubject'
import { InvitationSchema } from '../../src/objects/social/Invitation'
import { InvitationSubjectSchema } from '../../src/objects/social/InvitationSubject'
import { CommandErrorSchema } from '../../src/objects/system/CommandError'
import { ConflictReasonSchema } from '../../src/objects/system/ConflictReason'
import { ForbiddenReasonSchema } from '../../src/objects/system/ForbiddenReason'
import { IdempotencyKeySchema } from '../../src/objects/system/IdempotencyKey'
import { ReleaseIdSchema } from '../../src/objects/system/ReleaseId'
import { TimestampSchema } from '../../src/objects/system/Timestamp'
import { ArtIndexSchema } from '../../src/objects/system/apiTypes/ArtIndex'
import { LanInfoSchema } from '../../src/objects/system/apiTypes/LanInfo'
import { GameRulesSchema } from '../../src/objects/world/GameRules'
import { TileSchema } from '../../src/objects/world/Tile'
import { WorldEventSchema } from '../../src/objects/world/WorldEvent'
import { AvatarRevisionSchema } from '../../src/objects/world/AvatarRevision'
import { AtlasSnapshotSchema } from '../../src/objects/world/apiTypes/AtlasSnapshot'
import { EnterWorldRequestSchema } from '../../src/objects/world/apiTypes/EnterWorldRequest'
import { LeaveWorldRequestSchema } from '../../src/objects/world/apiTypes/LeaveWorldRequest'
import { PortalBriefSchema } from '../../src/objects/world/apiTypes/PortalBrief'
import { UsePortalRequestSchema } from '../../src/objects/world/apiTypes/UsePortalRequest'
import { WorldInfoSchema } from '../../src/objects/world/apiTypes/WorldInfo'
import { ZoneCountSchema } from '../../src/objects/world/apiTypes/ZoneCount'
import { ControlChoiceSchema } from '../../src/objects/world/apiTypes/ControlChoice'
import { DelegationRequestSchema } from '../../src/objects/world/apiTypes/DelegationRequest'
import { RepelRequestSchema } from '../../src/objects/world/apiTypes/RepelRequest'
import { RepelResultSchema } from '../../src/objects/world/apiTypes/RepelResult'
import { MoveTicketSchema } from '../../src/objects/world/apiTypes/MoveTicket'
import { MoveToRequestSchema } from '../../src/objects/world/apiTypes/MoveToRequest'
import { TeleportRequestSchema } from '../../src/objects/world/apiTypes/TeleportRequest'
import { AvatarViewSchema } from '../../src/objects/world/AvatarView'
import { HpSchema } from '../../src/objects/world/Hp'
import { MpSchema } from '../../src/objects/world/Mp'
import { SelfStatusSchema } from '../../src/objects/world/SelfStatus'
import { MapMetaSchema } from '../../src/objects/world/MapMeta'
import { SceneIdSchema } from '../../src/objects/world/SceneId'
import { ZoneIdSchema } from '../../src/objects/world/ZoneId'
import { AgentGateSchema } from '../../src/objects/world/AgentGate'
import { BlockerSchema } from '../../src/objects/world/Blocker'
import { ControllerSchema } from '../../src/objects/world/Controller'
import { PresenceSchema } from '../../src/objects/world/Presence'
import { FacingSchema } from '../../src/objects/world/Facing'
import { RouteSchema } from '../../src/objects/world/Route'
import { WalkInputSchema } from '../../src/objects/world/WalkInput'
import { WalkSeqSchema } from '../../src/objects/world/WalkSeq'

type Decoder = {safeParse(input: unknown): {success: boolean}}
export const samples = new Map<Decoder, unknown>()
export function responseSample(schema: Decoder): unknown {
  if (!samples.has(schema)) throw new Error('缺少测试响应')
  return samples.get(schema)
}
const sample = (schema: Decoder, input: unknown) => {
  samples.set(schema, input)
}
const id = (n: number) => 'a2345678-1234-4234-9234-' + String(n).padStart(12, '0')
const a = id(1), b = id(2), c = id(3), conversation = id(4), key = id(5)
const at = '2026-01-02T03:04:05.006Z', expiresAt = '2026-01-02T04:04:05.006Z'
const revision = '3'.repeat(32), release = 'rel-' + '1'.repeat(64)
const login = { email: 'demo@example.test', password: 'example123' }
const account = {id:a, email:login.email, handle:'abc'}
sample(AccountSchema,account)
sample(AccountIdSchema,a)
sample(ActorSchema,{account,via:'Human'})
sample(ActorKindSchema,'Human')
sample(AgentLinkSchema,{paired:false})
sample(EmailSchema,login.email)
sample(HandleSchema,account.handle)
sample(LoginRequestSchema,login)
sample(RegisterRequestSchema,{...login,handle:'abc'})
sample(PasswordSchema,login.password)
sample(PairingCodeSchema,'ABCD2345')
sample(PairingCodeIssuedSchema,{code:'ABCD2345',expiresAt})
sample(ArtIndexSchema,{release})
sample(ReleaseIdSchema,release)
sample(TimestampSchema,at)
sample(IdempotencyKeySchema,key)
sample(CommandErrorSchema,{kind:'Conflict',reason:'cardChanged'})
sample(ConflictReasonSchema,'staleWorld')
sample(ForbiddenReasonSchema,'pilot')
sample(LanInfoSchema,{urls:['http://localhost']})

const face = {displayName:'昵称',bio:'',tags:['x'],skinId:'default'}
const card = {accountId:a,handle:'abc',face}
const patch = {about:{after:'你好'}}
sample(DisplayNameSchema,'👩')
sample(CardBioSchema,'')
sample(CardAboutSchema,'内容')
sample(InterestTagSchema,'话题')
sample(DirectorySearchTermSchema,'abc')
sample(DirectoryPageSchema,{cards:[card]})
sample(SkinSchema,{id:'default',name:'默认',series:'summer'})
sample(SkinIdSchema,'default')
sample(ChangeSkinRequestSchema,{expected:'default',skinId:'summer_1'})
sample(PlayerCardSchema,card)
sample(CardFaceSchema,face)
sample(FieldChangeSchema(DisplayNameSchema),{before:'甲',after:'乙'})
sample(CardFaceChangeSchema,{before:face,after:{...face,displayName:'新'}})
sample(CardPatchSchema,patch)
sample(CardProposalRequestSchema,{patch,note:'建议'})
sample(CardProposalSchema,{id:c,patch,note:'建议',createdAt:at})
sample(CardProposalDecisionSchema,{id:c,accept:true})
sample(CardProposalIdSchema,c)
const ask = {id:c,question:'要加入吗？',options:['可以','取消'],askedAt:at,expiresAt}
sample(AskIdSchema,c)
sample(ChoiceIndexSchema,0)
sample(AskAnswerRequestSchema,{ask:c,choice:1})
sample(OwnerAskSchema,ask)
sample(CircleRateSchema,2)
sample(GreetRateSchema,5)
sample(AutoAcceptSchema,'Never')
sample(ReportPolicySchema,'Never')
sample(ReplyScopeSchema,'Everyone')
sample(AgentSettingsSchema,agentSettingsDefaults)
sample(StoredAgentSettingsSchema,{settings:agentSettingsDefaults,updatedAt:at})

const author = {kind:'Player',via:'Human',id:a}
const message = {conversation,seq:1,author,body:'正文',flags:[],sentAt:at}
const channel = {kind:'Direct'}
sample(AuthorSchema,author)
sample(MessageSchema,message)
sample(MessageBodySchema,'多行\n文字')
sample(MessageSeqSchema,0)
sample(ConversationKindSchema,channel)
sample(ConversationIdSchema,conversation)
sample(ClearRequestSchema,{conversation,upTo:0})
sample(ClearResultSchema,{conversation,clearedTo:0})
sample(ReadRequestSchema,{conversation,upTo:0})
sample(RiskFlagSchema,'CodeLike')
sample(SendRequestSchema,{conversation,body:'你好',key})
sample(InboxEntrySchema,{conversation,channel,unread:1,last:message})
sample(ChatEventSchema,{kind:'Posted',message})

const tile = {x:2,y:3}, scene = 'plaza', zoneId = 'zone-1'
const circle = {id:c,conversation,creator:a,scene,center:tile,name:'读书',phase:{kind:'Proposed',expiresAt},members:[a]}
const group = {id:c,conversation,owner:a,name:'朋友',members:[a,b,c],phase:{kind:'Active'}}
const inv = {from:a,to:b,subject:{kind:'ToGroup',group:c}}
const friend = {from:a,to:b,subject:{kind:'Promote'},expiresAt}
const missed = {invitation:friend,expiredAt:expiresAt}
const friendship = {other:b,conversation,tier:{kind:'Permanent'}}
const relations = {friends:[friendship],circles:[circle],groups:[group],incoming:[inv],outgoing:[],blocked:[]}
sample(CircleSchema,circle)
sample(CircleIdSchema,c)
sample(ChannelNameSchema,'读书')
sample(CirclePhaseSchema,circle.phase)
sample(CircleCreateRequestSchema,{name:'读书',key})
sample(CircleRenameRequestSchema,{circle:c,name:'散步'})
sample(CircleMembershipRequestSchema,{circle:c})
sample(SaveAsGroupRequestSchema,{circle:c,name:'朋友'})
sample(GroupSchema,group)
sample(GroupIdSchema,c)
sample(GroupPhaseSchema,group.phase)
sample(GroupInviteRequestSchema,{group:c,to:b})
sample(LeaveGroupRequestSchema,{group:c})
sample(GroupRespondRequestSchema,{group:c,accept:true})
sample(AcquaintRequestSchema,{to:b,key})
sample(PromoteRequestSchema,{to:b})
sample(PromoteProgressSchema,{mine:0,theirs:2,needed:3})
sample(FriendshipSchema,friendship)
sample(FriendTierSchema,friendship.tier)
sample(OtherRequestSchema,{other:b})
sample(InvitationSchema,inv)
sample(InvitationSubjectSchema,inv.subject)
sample(FriendInvitationSubjectSchema,friend.subject)
sample(DismissMissedRequestSchema,{from:a,subject:friend.subject})
sample(RespondRequestSchema,{from:a,subject:friend.subject,accept:false})
sample(MissedRequestSchema,missed)
sample(RequestsSchema,{pending:[inv],missed:[missed],queued:0})
sample(RelationsSchema,relations)
sample(SocialEventSchema,{kind:'CircleChanged',circle})

const crowd={center:tile,count:1}, lineId=id(8)
const line={id:lineId,from:a,handle:'abc',text:'大家好',at}
const speech={kind:'Allowed'}
sample(CrowdSchema,crowd)
sample(CrowdMapSchema,{scene,crowds:[crowd]})
sample(GlobalLineIdSchema,lineId)
sample(GlobalTextSchema,line.text)
sample(GlobalLineSchema,line)
sample(GlobalTextByJSONSchema,{text:'大家好'})
sample(GlobalSpeechGateSchema,speech)
sample(GlobalChatPageSchema,{lines:[line],gate:speech})
sample(ReportRequestSchema,{lineId,reason:'异常'})

const rules = {
  "entryCost": 20.0,
  "mpMax": 100.0,
  "mpRegenPerSec": 4.0,
  "mpPerTileWalked": 0.5,
  "teleportBaseCost": 20.0,
  "teleportCostPerTile": 0.1,
  "teleportMaxCost": 60.0,
  "circleCreateCost": 50.0,
  "acquaintCost": 8.0,
  "messageCost": 1.0,
  "repelCost": 10.0,
  "hpMax": 100,
  "hpRegenPerMin": 6,
  "repelDamage": 25,
  "knockoutCooldownSec": 300,
  "visionRadius": 10,
  "interactRadius": 4.0,
  "repelRadius": 3.0,
  "circleRadius": 4.0,
  "walkSpeedTilesPerSec": 4.0,
  "moveMaxSteps": 40,
  "inviteTtlSec": 600,
  "missedKeepDays": 7,
  "pendingRequestCap": 20,
  "proposedSec": 60,
  "settleQuorum": 3,
  "settledIdleExpireHours": 72,
  "tempFriendTtlHours": 24,
  "wsPingSec": 20,
  "connectionTimeoutSec": 45,
  "presenceGraceSec": 90,
  "agentTimeoutSec": 60,
  "observeMaxWaitSec": 25,
  "promoteMinMessagesEach": 3
}
const map={scene,zoneId,width:30,height:20,tileSizePx:16,attribution:'校园'}
const info={maps:[map],release,rules}
const zone={zoneId,name:'室外',online:0,capacity:10,isOpen:true}
const presence={delegation:'Agent',revision,worldPages:0}
const gate={presence,blockers:['AgentOffline']}
const avatar={accountId:a,scene,tile,facing:'E',controller:{kind:'Human'}}
const self={avatar,mp:10}
sample(AgentGateSchema,gate)
sample(AtlasSnapshotSchema,{sampledAt:at,revision,mp:10,zones:[zone]})
sample(AvatarViewSchema,avatar)
sample(PresenceSchema,presence)
sample(BlockerSchema,'AgentOffline')
sample(FacingSchema,'E')
sample(ControlChoiceSchema,'Take20')
sample(ControllerSchema,{kind:'Agent',hp:0})
sample(GameRulesSchema,rules)
sample(MapMetaSchema,map)
sample(MpSchema,0.125)
sample(HpSchema,0)
sample(TileSchema,tile)
sample(ZoneIdSchema,zoneId)
sample(ZoneCountSchema,zone)
sample(SceneIdSchema,scene)
sample(PortalBriefSchema,{entrance:tile,destination:scene})
sample(MoveTicketSchema,{steps:0,arriveAt:at})
sample(MoveToRequestSchema,{expected:revision,target:tile})
sample(TeleportRequestSchema,{expected:revision,target:tile})
sample(RepelRequestSchema,{expected:revision,target:b})
sample(RepelResultSchema,{kind:'InScene',avatar:{...avatar,controller:{kind:'Agent',hp:25}}})
sample(RouteSchema,{target:tile,remaining:1})
sample(SelfStatusSchema,self)
sample(WorldInfoSchema,info)
sample(AvatarRevisionSchema,revision)
sample(WorldEventSchema,{kind:'Repelled',target:a,by:b,hp:25})
sample(EnterWorldRequestSchema,{zoneId,expected:revision})
sample(LeaveWorldRequestSchema,{expected:revision})
sample(UsePortalRequestSchema,{expected:revision,entrance:tile})
sample(DelegationRequestSchema,{choice:'Agent',expected:revision})

const walk={direction:'E',seq:1}
sample(WalkSeqSchema,1)
sample(WalkInputSchema,walk)
sample(PilotLeaseIdSchema,c)
sample(TabRoleSchema,'Occupied')
sample(ClientFrameSchema,{kind:'Walk',revision,input:walk})
sample(ServerFrameSchema,{kind:'Welcome',role:'Pilot',lease:a,gate,info})
sample(EventSchema,{kind:'AskPosted',ask})

export const fixtures = { id, a, b, c, conversation, key, at, expiresAt, revision, login, account, face, card, ask, message, channel, scene, circle, group, inv, friend, missed, friendship, relations, lineId, line, speech, rules, map, info, zone, presence, gate, avatar, self, walk }
