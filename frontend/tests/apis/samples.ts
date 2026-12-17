import { AskAnswerRequestSchema } from '../../src/apis/agent/objects/apiTypes/owner/AskAnswerRequest'
import { CardProposalDecisionSchema } from '../../src/apis/agent/objects/apiTypes/owner/CardProposalDecision'
import { CardProposalRequestSchema } from '../../src/apis/agent/objects/apiTypes/owner/CardProposalRequest'
import { ChoiceIndexSchema } from '../../src/apis/agent/objects/apiTypes/owner/ChoiceIndex'
import { AskIdSchema } from '../../src/apis/agent/objects/owner/AskId'
import { CardProposalSchema } from '../../src/apis/agent/objects/owner/CardProposal'
import { CardProposalIdSchema } from '../../src/apis/agent/objects/owner/CardProposalId'
import { OwnerAskSchema } from '../../src/apis/agent/objects/owner/OwnerAsk'
import { AgentSettingsSchema, agentSettingsDefaults } from '../../src/apis/agent/objects/settings/AgentSettings'
import { AutoAcceptSchema } from '../../src/apis/agent/objects/settings/AutoAccept'
import { CircleRateSchema } from '../../src/apis/agent/objects/settings/CircleRate'
import { GreetRateSchema } from '../../src/apis/agent/objects/settings/GreetRate'
import { InjectionPolicySchema } from '../../src/apis/agent/objects/settings/InjectionPolicy'
import { ReplyScopeSchema } from '../../src/apis/agent/objects/settings/ReplyScope'
import { ReportPolicySchema } from '../../src/apis/agent/objects/settings/ReportPolicy'
import { StoredAgentSettingsSchema } from '../../src/apis/agent/objects/settings/StoredAgentSettings'
import { TokenBudgetSchema } from '../../src/apis/agent/objects/settings/TokenBudget'
import { ChatEventSchema } from '../../src/apis/chat/objects/ChatEvent'
import { ConversationIdSchema } from '../../src/apis/chat/objects/ConversationId'
import { MessageSeqSchema } from '../../src/apis/chat/objects/MessageSeq'
import { ClearRequestSchema } from '../../src/apis/chat/objects/apiTypes/ClearRequest'
import { ClearResultSchema } from '../../src/apis/chat/objects/apiTypes/ClearResult'
import { InboxEntrySchema } from '../../src/apis/chat/objects/apiTypes/InboxEntry'
import { ReadRequestSchema } from '../../src/apis/chat/objects/apiTypes/ReadRequest'
import { SendRequestSchema } from '../../src/apis/chat/objects/apiTypes/SendRequest'
import { ConversationKindSchema } from '../../src/apis/chat/objects/conversations/ConversationKind'
import { AuthorSchema } from '../../src/apis/chat/objects/messages/Author'
import { MessageSchema } from '../../src/apis/chat/objects/messages/Message'
import { MessageBodySchema } from '../../src/apis/chat/objects/messages/MessageBody'
import { RiskFlagSchema } from '../../src/apis/chat/objects/messages/RiskFlag'
import { CrowdSchema } from '../../src/apis/community/objects/Crowd'
import { CommunityInfoSchema } from '../../src/apis/community/objects/apiTypes/CommunityInfo'
import { CrowdMapSchema } from '../../src/apis/community/objects/apiTypes/CrowdMap'
import { GlobalChatPageSchema } from '../../src/apis/community/objects/apiTypes/GlobalChatPage'
import { GlobalSaySchema } from '../../src/apis/community/objects/apiTypes/GlobalSay'
import { ReportRequestSchema } from '../../src/apis/community/objects/apiTypes/ReportRequest'
import { VisibilitySchema } from '../../src/apis/community/objects/apiTypes/Visibility'
import { GlobalEpochSchema } from '../../src/apis/community/objects/global/GlobalEpoch'
import { GlobalLineSchema } from '../../src/apis/community/objects/global/GlobalLine'
import { GlobalSpeechGateSchema } from '../../src/apis/community/objects/global/GlobalSpeechGate'
import { GlobalTextSchema } from '../../src/apis/community/objects/global/GlobalText'
import { AccountSchema } from '../../src/apis/identity/objects/Account'
import { AccountIdSchema } from '../../src/apis/identity/objects/AccountId'
import { ActorSchema } from '../../src/apis/identity/objects/Actor'
import { ActorKindSchema } from '../../src/apis/identity/objects/ActorKind'
import { EmailSchema } from '../../src/apis/identity/objects/Email'
import { HandleSchema } from '../../src/apis/identity/objects/Handle'
import { AgentLinkSchema } from '../../src/apis/identity/objects/apiTypes/AgentLink'
import { LoginRequestSchema } from '../../src/apis/identity/objects/apiTypes/LoginRequest'
import { PairingCodeIssuedSchema } from '../../src/apis/identity/objects/apiTypes/PairingCodeIssued'
import { RegisterRequestSchema } from '../../src/apis/identity/objects/apiTypes/RegisterRequest'
import { PasswordSchema } from '../../src/apis/identity/objects/credentials/Password'
import { PairingCodeSchema } from '../../src/apis/identity/objects/pairing/PairingCode'
import { CardFaceSchema } from '../../src/apis/profile/objects/CardFace'
import { CardPatchSchema } from '../../src/apis/profile/objects/CardPatch'
import { FieldChangeSchema } from '../../src/apis/profile/objects/FieldChange'
import { PlayerCardSchema } from '../../src/apis/profile/objects/PlayerCard'
import { CardFaceChangeSchema } from '../../src/apis/profile/objects/apiTypes/CardFaceChange'
import { ChangeSkinRequestSchema } from '../../src/apis/profile/objects/apiTypes/ChangeSkinRequest'
import { DirectoryPageSchema } from '../../src/apis/profile/objects/apiTypes/DirectoryPage'
import { DirectorySearchTermSchema } from '../../src/apis/profile/objects/apiTypes/DirectorySearchTerm'
import { CampusIdentitySchema } from '../../src/apis/profile/objects/fields/CampusIdentity'
import { CardAboutSchema } from '../../src/apis/profile/objects/fields/CardAbout'
import { CardBioSchema } from '../../src/apis/profile/objects/fields/CardBio'
import { CollegeSchema } from '../../src/apis/profile/objects/fields/College'
import { DisplayNameSchema } from '../../src/apis/profile/objects/fields/DisplayName'
import { InterestTagSchema } from '../../src/apis/profile/objects/fields/InterestTag'
import { SkinSchema } from '../../src/apis/profile/objects/skins/Skin'
import { SkinIdSchema } from '../../src/apis/profile/objects/skins/SkinId'
import { EventSchema } from '../../src/apis/realtime/objects/Event'
import { PilotLeaseIdSchema } from '../../src/apis/realtime/objects/PilotLeaseId'
import { TabRoleSchema } from '../../src/apis/realtime/objects/TabRole'
import { ClientFrameSchema } from '../../src/apis/realtime/objects/apiTypes/ClientFrame'
import { ServerFrameSchema } from '../../src/apis/realtime/objects/apiTypes/ServerFrame'
import { ChannelNameSchema } from '../../src/apis/social/objects/ChannelName'
import { SocialEventSchema } from '../../src/apis/social/objects/SocialEvent'
import { RelationsSchema } from '../../src/apis/social/objects/apiTypes/Relations'
import { CircleCreateRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleCreateRequest'
import { CircleInviteRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleInviteRequest'
import { CircleOpennessRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleOpennessRequest'
import { CircleRenameRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleRenameRequest'
import { CircleRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleRequest'
import { CircleRespondRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleRespondRequest'
import { AcquaintRequestSchema } from '../../src/apis/social/objects/apiTypes/friends/AcquaintRequest'
import { OtherRequestSchema } from '../../src/apis/social/objects/apiTypes/friends/OtherRequest'
import { PromoteRequestSchema } from '../../src/apis/social/objects/apiTypes/friends/PromoteRequest'
import { RespondRequestSchema } from '../../src/apis/social/objects/apiTypes/friends/RespondRequest'
import { GroupInviteRequestSchema } from '../../src/apis/social/objects/apiTypes/groups/GroupInviteRequest'
import { GroupRequestSchema } from '../../src/apis/social/objects/apiTypes/groups/GroupRequest'
import { GroupRespondRequestSchema } from '../../src/apis/social/objects/apiTypes/groups/GroupRespondRequest'
import { SaveAsGroupRequestSchema } from '../../src/apis/social/objects/apiTypes/groups/SaveAsGroupRequest'
import { DismissMissedRequestSchema } from '../../src/apis/social/objects/apiTypes/requests/DismissMissedRequest'
import { MissedRequestSchema } from '../../src/apis/social/objects/apiTypes/requests/MissedRequest'
import { RequestsSchema } from '../../src/apis/social/objects/apiTypes/requests/Requests'
import { CircleSchema } from '../../src/apis/social/objects/circles/Circle'
import { CircleIdSchema } from '../../src/apis/social/objects/circles/CircleId'
import { CirclePhaseSchema } from '../../src/apis/social/objects/circles/CirclePhase'
import { OpennessSchema } from '../../src/apis/social/objects/circles/Openness'
import { FriendTierSchema } from '../../src/apis/social/objects/friends/FriendTier'
import { FriendshipSchema } from '../../src/apis/social/objects/friends/Friendship'
import { PromoteProgressSchema } from '../../src/apis/social/objects/friends/PromoteProgress'
import { GroupSchema } from '../../src/apis/social/objects/groups/Group'
import { GroupIdSchema } from '../../src/apis/social/objects/groups/GroupId'
import { GroupPhaseSchema } from '../../src/apis/social/objects/groups/GroupPhase'
import { FriendInvitationSubjectSchema } from '../../src/apis/social/objects/invitations/FriendInvitationSubject'
import { InvitationSchema } from '../../src/apis/social/objects/invitations/Invitation'
import { InvitationSubjectSchema } from '../../src/apis/social/objects/invitations/InvitationSubject'
import { CommandErrorSchema } from '../../src/apis/system/objects/CommandError'
import { ConflictReasonSchema } from '../../src/apis/system/objects/ConflictReason'
import { ForbiddenReasonSchema } from '../../src/apis/system/objects/ForbiddenReason'
import { IdempotencyKeySchema } from '../../src/apis/system/objects/IdempotencyKey'
import { ReleaseIdSchema } from '../../src/apis/system/objects/ReleaseId'
import { TimestampSchema } from '../../src/apis/system/objects/Timestamp'
import { ArtIndexSchema } from '../../src/apis/system/objects/apiTypes/ArtIndex'
import { LanInfoSchema } from '../../src/apis/system/objects/apiTypes/LanInfo'
import { GameRulesSchema } from '../../src/apis/world/objects/GameRules'
import { TileSchema } from '../../src/apis/world/objects/Tile'
import { WorldEventSchema } from '../../src/apis/world/objects/WorldEvent'
import { WorldRevisionSchema } from '../../src/apis/world/objects/WorldRevision'
import { AtlasSnapshotSchema } from '../../src/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import { EnterWorldRequestSchema } from '../../src/apis/world/objects/apiTypes/campus/EnterWorldRequest'
import { LeaveWorldRequestSchema } from '../../src/apis/world/objects/apiTypes/campus/LeaveWorldRequest'
import { PortalBriefSchema } from '../../src/apis/world/objects/apiTypes/campus/PortalBrief'
import { UsePortalRequestSchema } from '../../src/apis/world/objects/apiTypes/campus/UsePortalRequest'
import { WorldInfoSchema } from '../../src/apis/world/objects/apiTypes/campus/WorldInfo'
import { ZoneCountSchema } from '../../src/apis/world/objects/apiTypes/campus/ZoneCount'
import { ControlChoiceSchema } from '../../src/apis/world/objects/apiTypes/control/ControlChoice'
import { DelegationRequestSchema } from '../../src/apis/world/objects/apiTypes/control/DelegationRequest'
import { RepelRequestSchema } from '../../src/apis/world/objects/apiTypes/control/RepelRequest'
import { RepelResultSchema } from '../../src/apis/world/objects/apiTypes/control/RepelResult'
import { MoveTicketSchema } from '../../src/apis/world/objects/apiTypes/movement/MoveTicket'
import { MoveToRequestSchema } from '../../src/apis/world/objects/apiTypes/movement/MoveToRequest'
import { TeleportRequestSchema } from '../../src/apis/world/objects/apiTypes/movement/TeleportRequest'
import { AvatarViewSchema } from '../../src/apis/world/objects/avatars/AvatarView'
import { HpSchema } from '../../src/apis/world/objects/avatars/Hp'
import { MpSchema } from '../../src/apis/world/objects/avatars/Mp'
import { SelfStatusSchema } from '../../src/apis/world/objects/avatars/SelfStatus'
import { MapMetaSchema } from '../../src/apis/world/objects/campus/MapMeta'
import { SceneIdSchema } from '../../src/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from '../../src/apis/world/objects/campus/ZoneId'
import { AgentGateSchema } from '../../src/apis/world/objects/control/AgentGate'
import { BlockerSchema } from '../../src/apis/world/objects/control/Blocker'
import { ControllerSchema } from '../../src/apis/world/objects/control/Controller'
import { PresenceSchema } from '../../src/apis/world/objects/control/Presence'
import { FacingSchema } from '../../src/apis/world/objects/movement/Facing'
import { RouteSchema } from '../../src/apis/world/objects/movement/Route'
import { WalkInputSchema } from '../../src/apis/world/objects/movement/WalkInput'
import { WalkSeqSchema } from '../../src/apis/world/objects/movement/WalkSeq'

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
sample(CampusIdentitySchema,'Staff')
sample(CollegeSchema,'学院')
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
sample(AutoAcceptSchema,'FriendsOnly')
sample(InjectionPolicySchema,'PauseAndAsk')
sample(ReportPolicySchema,'Never')
sample(ReplyScopeSchema,'Everyone')
sample(TokenBudgetSchema,'Lean')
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
const circle = {id:c,conversation,creator:a,scene,center:tile,name:'读书',phase:{kind:'Forming',deadline:at},members:[a]}
const group = {id:c,conversation,owner:a,name:'朋友',members:[a,b,c],phase:{kind:'Active'}}
const inv = {from:a,to:b,subject:{kind:'ToCircle',circle:c}}
const friend = {from:a,to:b,subject:{kind:'Promote'},expiresAt}
const missed = {invitation:friend,expiredAt:expiresAt,senderVisible:true}
const friendship = {other:b,conversation,tier:{kind:'Permanent'}}
const relations = {friends:[friendship],circles:[circle],groups:[group],incoming:[inv],outgoing:[],blocked:[]}
sample(CircleSchema,circle)
sample(CircleIdSchema,c)
sample(ChannelNameSchema,'读书')
sample(CirclePhaseSchema,circle.phase)
sample(OpennessSchema,'Open')
sample(CircleCreateRequestSchema,{name:'读书',key})
sample(CircleInviteRequestSchema,{circle:c,to:b,key})
sample(CircleOpennessRequestSchema,{circle:c,openness:'Open'})
sample(CircleRenameRequestSchema,{circle:c,name:'散步'})
sample(CircleRequestSchema,{circle:c})
sample(CircleRespondRequestSchema,{circle:c,accept:false})
sample(SaveAsGroupRequestSchema,{circle:c,name:'朋友'})
sample(GroupSchema,group)
sample(GroupIdSchema,c)
sample(GroupPhaseSchema,group.phase)
sample(GroupInviteRequestSchema,{group:c,to:b})
sample(GroupRequestSchema,{group:c})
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

const crowd={center:tile,count:1}, epoch=id(8)
const line={epoch,seq:1,from:a,handle:'abc',text:'大家好',at}
const speech={kind:'Allowed'}
sample(CommunityInfoSchema,{inviteRequired:true})
sample(CrowdSchema,crowd)
sample(CrowdMapSchema,{scene,crowds:[crowd],invisible:false})
sample(VisibilitySchema,{invisible:true})
sample(GlobalEpochSchema,epoch)
sample(GlobalTextSchema,line.text)
sample(GlobalLineSchema,line)
sample(GlobalSaySchema,{text:'大家好'})
sample(GlobalSpeechGateSchema,speech)
sample(GlobalChatPageSchema,{epoch,lines:[line],gate:speech})
sample(ReportRequestSchema,{epoch,seq:1,reason:'异常'})

const rules = {
  "entryCost": 20.0,
  "mpMax": 100.0,
  "mpRegenPerSec": 4.0,
  "mpPerTileWalked": 0.5,
  "teleportBaseCost": 20.0,
  "teleportCostPerTile": 0.1,
  "teleportMaxCost": 60.0,
  "circleCreateCost": 15.0,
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
  "formingSec": 90,
  "settleQuorum": 3,
  "scatterGraceSec": 30,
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
sample(WorldRevisionSchema,revision)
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

export const fixtures = { id, a, b, c, conversation, key, at, expiresAt, revision, login, account, face, card, ask, message, channel, scene, circle, group, inv, friend, missed, friendship, relations, epoch, line, speech, rules, map, info, zone, presence, gate, avatar, self, walk }
