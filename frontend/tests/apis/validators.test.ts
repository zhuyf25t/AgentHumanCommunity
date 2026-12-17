import { it } from 'vitest'
import { samples, fixtures } from './samples'
import assert from 'node:assert/strict'
import {selectAnswer} from '../../src/features/agent/answerAsk'
import { ChoiceIndexSchema } from '../../src/apis/agent/objects/apiTypes/owner/ChoiceIndex'
import { OwnerAskSchema } from '../../src/apis/agent/objects/owner/OwnerAsk'
import { InboxEntrySchema } from '../../src/apis/chat/objects/apiTypes/InboxEntry'
import { MessageSchema } from '../../src/apis/chat/objects/messages/Message'
import { MessageBodySchema } from '../../src/apis/chat/objects/messages/MessageBody'
import { GlobalChatPageSchema } from '../../src/apis/community/objects/apiTypes/GlobalChatPage'
import { ReportRequestSchema } from '../../src/apis/community/objects/apiTypes/ReportRequest'
import { GlobalLineSchema } from '../../src/apis/community/objects/global/GlobalLine'
import { GlobalTextSchema } from '../../src/apis/community/objects/global/GlobalText'
import { AccountSchema } from '../../src/apis/identity/objects/Account'
import { EmailSchema } from '../../src/apis/identity/objects/Email'
import { AgentLinkSchema } from '../../src/apis/identity/objects/apiTypes/AgentLink'
import { LoginRequestSchema } from '../../src/apis/identity/objects/apiTypes/LoginRequest'
import { RegisterRequestSchema } from '../../src/apis/identity/objects/apiTypes/RegisterRequest'
import { PasswordSchema } from '../../src/apis/identity/objects/credentials/Password'
import { PairingCodeSchema } from '../../src/apis/identity/objects/pairing/PairingCode'
import { CardFaceSchema } from '../../src/apis/profile/objects/CardFace'
import { CardPatchSchema } from '../../src/apis/profile/objects/CardPatch'
import { DirectoryPageSchema } from '../../src/apis/profile/objects/apiTypes/DirectoryPage'
import { DirectorySearchTermSchema } from '../../src/apis/profile/objects/apiTypes/DirectorySearchTerm'
import { CardBioSchema } from '../../src/apis/profile/objects/fields/CardBio'
import { DisplayNameSchema } from '../../src/apis/profile/objects/fields/DisplayName'
import { PilotLeaseIdSchema } from '../../src/apis/realtime/objects/PilotLeaseId'
import { ClientFrameSchema } from '../../src/apis/realtime/objects/apiTypes/ClientFrame'
import { ServerFrameSchema } from '../../src/apis/realtime/objects/apiTypes/ServerFrame'
import { RelationsSchema } from '../../src/apis/social/objects/apiTypes/Relations'
import { CircleInviteRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleInviteRequest'
import { RespondRequestSchema } from '../../src/apis/social/objects/apiTypes/friends/RespondRequest'
import { RequestsSchema } from '../../src/apis/social/objects/apiTypes/requests/Requests'
import { CircleSchema } from '../../src/apis/social/objects/circles/Circle'
import { GroupSchema } from '../../src/apis/social/objects/groups/Group'
import { InvitationSchema } from '../../src/apis/social/objects/invitations/Invitation'
import { CommandErrorSchema } from '../../src/apis/system/objects/CommandError'
import { GameRulesSchema } from '../../src/apis/world/objects/GameRules'
import { TileSchema } from '../../src/apis/world/objects/Tile'
import { WorldEventSchema } from '../../src/apis/world/objects/WorldEvent'
import { AtlasSnapshotSchema } from '../../src/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import { WorldInfoSchema } from '../../src/apis/world/objects/apiTypes/campus/WorldInfo'
import { ZoneCountSchema } from '../../src/apis/world/objects/apiTypes/campus/ZoneCount'
import { RepelResultSchema } from '../../src/apis/world/objects/apiTypes/control/RepelResult'
import { HpSchema } from '../../src/apis/world/objects/avatars/Hp'
import { MpSchema } from '../../src/apis/world/objects/avatars/Mp'
import { AgentGateSchema } from '../../src/apis/world/objects/control/AgentGate'


it('148 个传输模型接受正例，拒绝非法结构和错误取值', () => {
  const { id, a, b, c, conversation, key, at, expiresAt, revision, login, account, face, card, ask, message, channel, scene, circle, group, inv, friend, missed, friendship, relations, epoch, line, speech, rules, map, info, zone, presence, gate, avatar, self, walk } = fixtures
  type Decoder = {safeParse(input: unknown): {success: boolean}}
  let accepted = 0
  let rejected = 0
  const valid = (schema: Decoder, input: unknown) => {
    assert.equal(schema.safeParse(input).success, true, 'Valid case ' + (accepted + 1))
    accepted++
  }
  const invalid = (schema: Decoder, input: unknown) => {
    assert.equal(schema.safeParse(input).success, false, 'Invalid case ' + (rejected + 1))
    rejected++
  }
  for (const [schema,input] of samples) {
    valid(schema,input)
    invalid(schema,null)
    if (input !== null && typeof input === 'object') invalid(schema,{ ...input, unwanted: 1 })
  }
  assert.equal(accepted,148)
  invalid(RepelResultSchema,{kind:'InScene',avatar})
  invalid(RepelResultSchema,{kind:'InScene',avatar:{...avatar,controller:{kind:'Agent',hp:0}}})
  valid(RepelResultSchema,{kind:'ReturnedToAtlas',target:a})
  assert.equal(DirectorySearchTermSchema.parse(' '.repeat(30000)+'LIN '),'LIN')
  assert.equal(DirectorySearchTermSchema.parse('İ'.repeat(20)),'İ'.repeat(20))
  invalid(DirectorySearchTermSchema,'İ'.repeat(21))
  invalid(DirectorySearchTermSchema,'   ')
  const immutableGate = AgentGateSchema.parse(gate)
  assert.equal(Reflect.set(immutableGate.presence,'delegation','Human'),false)

  valid(ClientFrameSchema,{kind:'StopWalk',revision,seq:2})
  valid(ClientFrameSchema,{kind:'TakeOver'})
  valid(ServerFrameSchema,{kind:'RoleChanged',role:'Monitor'})
  valid(ServerFrameSchema,{kind:'RoleChanged',role:'Pilot',lease:a})
  valid(ServerFrameSchema,{kind:'CampusChanged'})
  valid(ServerFrameSchema,{kind:'Roster',revision,avatars:[]})
  valid(ServerFrameSchema,{kind:'Status',revision,self,resolvedThrough:1})
  valid(ServerFrameSchema,{kind:'GateChanged',gate})
  valid(ServerFrameSchema,{kind:'Relay',event:{kind:'Chat',event:{kind:'Posted',message}}})
  invalid(ServerFrameSchema,{kind:'CampusChanged',online:1})
  invalid(ServerFrameSchema,{kind:'RoleChanged',role:'Monitor',lease:a})
  invalid(ServerFrameSchema,{kind:'RoleChanged',role:'Occupied',lease:null})
  invalid(ServerFrameSchema,{kind:'RoleChanged',role:'Pilot'})
  invalid(ServerFrameSchema,{kind:'Welcome',role:'Pilot',gate,info})
  invalid(ServerFrameSchema,{kind:'Welcome',role:'Monitor',lease:a,gate,info})
  invalid(ServerFrameSchema,{kind:'Roster',revision,avatars:[avatar,avatar]})
  invalid(ServerFrameSchema,{kind:'Roster',revision,avatars:[avatar,{...avatar,accountId:b,scene:'east'}]})
  invalid(ServerFrameSchema,{kind:'Relay',event:{kind:'Chat',event:{kind:'Posted',message,audience:[a]}}})
  invalid(ClientFrameSchema,{kind:'Walk',revision,input:{...walk,seq:0}})
  invalid(ClientFrameSchema,{kind:'StopWalk',revision,seq:Number.MAX_SAFE_INTEGER+1})
  invalid(ClientFrameSchema,{kind:'TakeOver',lease:a})
  invalid(ClientFrameSchema,{kind:'Welcome',role:'Monitor',gate,info})
  for (const bad of [undefined,null,'1',0,-1,1.5,Number.MAX_SAFE_INTEGER + 1])
    invalid(ServerFrameSchema,{kind:'Status',revision,self,resolvedThrough:bad})
  invalid(PilotLeaseIdSchema,a.toUpperCase())
  invalid(AgentGateSchema,{presence,blockers:[]})
  invalid(AgentGateSchema,{presence,blockers:['HumanControl','AgentOffline']})
  invalid(AgentGateSchema,{presence,blockers:['AgentOffline','AgentOffline']})
  invalid(AgentGateSchema,{presence:{...presence,delegation:'Human'},blockers:['AgentOffline']})
  invalid(CommandErrorSchema,{kind:'Paused',blockers:[]})
  invalid(CommandErrorSchema,{kind:'RateLimited',retryAfterMs:0})
  invalid(WorldInfoSchema,{...info,maps:[map,map]})
  invalid(AtlasSnapshotSchema,{sampledAt:at,revision,mp:10,zones:[zone,zone]})
  invalid(ZoneCountSchema,{...zone,online:11})
  invalid(WorldEventSchema,{kind:'Repelled',by:b,target:b,hp:1})
  invalid(GameRulesSchema,{...rules,connectionTimeoutSec:rules.wsPingSec})
  invalid(GameRulesSchema,{...rules,teleportMaxCost:1})
  invalid(GameRulesSchema,{...rules,entryCost:rules.mpMax+1})
  invalid(MpSchema,Infinity)
  invalid(HpSchema,2147483648)
  invalid(TileSchema,{x:1.5,y:2})

  valid(LoginRequestSchema,{...login,email:' Demo@Example.Test '})
  assert.equal(LoginRequestSchema.parse({...login,email:' Demo@Example.Test '}).email,login.email)
  invalid(AccountSchema,{...account,email:'Demo@Example.Test'})
  invalid(AccountSchema,{...account,email:' demo@example.test'})
  invalid(EmailSchema,'foo@example')
  invalid(RegisterRequestSchema,{...login,handle:'abc',invite:undefined})
  invalid(RegisterRequestSchema,{...login,handle:'abc',invite:null})
  invalid(LoginRequestSchema,{email:'',password:''})
  valid(PasswordSchema,'🙂'.repeat(4))
  invalid(PasswordSchema,'🙂'.repeat(3))
  invalid(PasswordSchema,'🙂'.repeat(65))
  invalid(PairingCodeSchema,'abcd2345')
  invalid(AgentLinkSchema,{paired:false,pairedAt:at})
  invalid(OwnerAskSchema,{...ask,options:['是',' 是 ']})
  invalid(OwnerAskSchema,{...ask,options:['是']})
  invalid(OwnerAskSchema,{...ask,expiresAt:at})
  invalid(ChoiceIndexSchema,4)
  invalid(CardFaceSchema,{...face,tags:['x','x']})
  invalid(CardFaceSchema,{...face,about:undefined})
  invalid(CardFaceSchema,{...face,campusIdentity:null})
  valid(DisplayNameSchema,'🙂'.repeat(16))
  invalid(DisplayNameSchema,'🙂'.repeat(17))
  invalid(DisplayNameSchema,'x\u0000y')
  invalid(CardBioSchema,'\ud800')
  valid(CardPatchSchema,{about:{before:'旧文本'}})
  invalid(CardPatchSchema,{about:{}})
  invalid(CardPatchSchema,{})
  invalid(CardPatchSchema,{tags:{before:['x'],after:['x']}})
  invalid(DirectoryPageSchema,{cards:[],next:'abc'})
  invalid(DirectoryPageSchema,{cards:[card,{...card,handle:'def'}]})
  invalid(DirectoryPageSchema,{cards:[card,{...card,accountId:b,handle:'aaa'}]})
  const full=Array.from({length:20},(_,i)=>({...card,accountId:id(i+20),handle:'h'+String(i+10)}))
  valid(DirectoryPageSchema,{cards:full,next:'h29'})
  invalid(DirectoryPageSchema,{cards:full,next:'h28'})

  invalid(MessageSchema,{...message,seq:0})
  invalid(MessageBodySchema,'a\u200bb')
  invalid(InboxEntrySchema,{conversation,channel,unread:1})
  invalid(InboxEntrySchema,{conversation:b,channel,unread:1,last:message})
  invalid(GroupSchema,{...group,members:[a,b]})
  invalid(GroupSchema,{...group,members:[b,c,id(7)]})
  invalid(CircleSchema,{...circle,members:[a,a]})
  invalid(RelationsSchema,{...relations,friends:[{...friendship,tier:{kind:'Temporary',expiresAt}}]})
  invalid(InvitationSchema,{...inv,expiresAt})
  invalid(InvitationSchema,{...inv,to:a})
  invalid(RespondRequestSchema,{from:a,subject:inv.subject,accept:true})
  invalid(RequestsSchema,{pending:[inv,{...inv,from:c}],missed:[],queued:0})
  invalid(RequestsSchema,{pending:[{from:a,to:b,subject:friend.subject}],missed:[],queued:0})
  invalid(ReportRequestSchema,{account:a,epoch,seq:1,reason:'违规'})
  invalid(ReportRequestSchema,{account:a,reason:'  '})
  invalid(ReportRequestSchema,{epoch,seq:0,reason:'违规'})
  invalid(GlobalChatPageSchema,{epoch,lines:[{...line,epoch:c}],gate:speech})
  invalid(GlobalChatPageSchema,{epoch,lines:[line,line],gate:speech})
  invalid(GlobalChatPageSchema,{epoch,lines:Array.from({length:201},(_,i)=>({...line,seq:i+1})),gate:speech})
  invalid(GlobalLineSchema,{...line,seq:Number.MAX_SAFE_INTEGER+1})
  invalid(GlobalTextSchema,'line\nbreak')
  console.log('schemas', {objects:148,accepted,rejected})

  const pendingAsk = OwnerAskSchema.parse(ask)
  assert.equal(selectAnswer(pendingAsk,3,Date.parse(at)),null)
  assert.equal(selectAnswer(pendingAsk,1,Date.parse(expiresAt)),null)
  assert.deepEqual(selectAnswer(pendingAsk,1,Date.parse(at)),{ask:c,choice:1})
  const knownGood=CircleInviteRequestSchema.parse({circle:c,to:b,key})
  const extendedInvite={...knownGood,extra:42}
  assert.equal(CircleInviteRequestSchema.safeParse(extendedInvite).success,false)
  console.log('C5, C6 context/extra-field checks OK')
})
