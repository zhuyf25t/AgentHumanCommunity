// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../objects/identity/AccountId'
import { AcquaintRequestSchema } from '../../objects/social/apiTypes/AcquaintRequest'
import { ActorSchema } from '../../objects/identity/Actor'
import { AgentGateSchema } from '../../objects/world/AgentGate'
import { AgentLinkSchema } from '../../objects/identity/apiTypes/AgentLink'
import { AgentSettingsSchema } from '../../objects/agent/AgentSettings'
import { AskAnswerRequestSchema } from '../../objects/agent/apiTypes/AskAnswerRequest'
import { AtlasSnapshotSchema } from '../../objects/world/apiTypes/AtlasSnapshot'
import { CardFaceChangeSchema } from '../../objects/profile/apiTypes/CardFaceChange'
import { CardProposalSchema } from '../../objects/agent/CardProposal'
import { CardProposalDecisionSchema } from '../../objects/agent/apiTypes/CardProposalDecision'
import { CardProposalRequestSchema } from '../../objects/agent/apiTypes/CardProposalRequest'
import { ChangeSkinRequestSchema } from '../../objects/profile/apiTypes/ChangeSkinRequest'
import { CircleSchema } from '../../objects/social/Circle'
import { CircleCreateRequestSchema } from '../../objects/social/apiTypes/CircleCreateRequest'
import { CircleMembershipRequestSchema } from '../../objects/social/apiTypes/CircleMembershipRequest'
import { CircleRenameRequestSchema } from '../../objects/social/apiTypes/CircleRenameRequest'
import { ClearRequestSchema } from '../../objects/chat/apiTypes/ClearRequest'
import { ClearResultSchema } from '../../objects/chat/apiTypes/ClearResult'
import { ConversationIdSchema } from '../../objects/chat/ConversationId'
import { CrowdMapSchema } from '../../objects/community/apiTypes/CrowdMap'
import { DelegationRequestSchema } from '../../objects/world/apiTypes/DelegationRequest'
import { DirectoryPageSchema } from '../../objects/profile/apiTypes/DirectoryPage'
import { DirectorySearchTermSchema } from '../../objects/profile/apiTypes/DirectorySearchTerm'
import { DismissMissedRequestSchema } from '../../objects/social/apiTypes/DismissMissedRequest'
import { EnterWorldRequestSchema } from '../../objects/world/apiTypes/EnterWorldRequest'
import { GlobalChatPageSchema } from '../../objects/community/apiTypes/GlobalChatPage'
import { GlobalLineSchema } from '../../objects/community/GlobalLine'
import { GlobalLineIdSchema } from '../../objects/community/GlobalLineId'
import { GlobalTextByJSONSchema } from '../../objects/community/apiTypes/GlobalTextByJSON'
import { GroupSchema } from '../../objects/social/Group'
import { GroupInviteRequestSchema } from '../../objects/social/apiTypes/GroupInviteRequest'
import { GroupRespondRequestSchema } from '../../objects/social/apiTypes/GroupRespondRequest'
import { HandleSchema } from '../../objects/identity/Handle'
import { InboxEntrySchema } from '../../objects/chat/apiTypes/InboxEntry'
import { InvitationSchema } from '../../objects/social/Invitation'
import { LanInfoSchema } from '../../objects/system/apiTypes/LanInfo'
import { LeaveGroupRequestSchema } from '../../objects/social/apiTypes/LeaveGroupRequest'
import { LeaveWorldRequestSchema } from '../../objects/world/apiTypes/LeaveWorldRequest'
import { LoginRequestSchema } from '../../objects/identity/apiTypes/LoginRequest'
import { MessageSchema } from '../../objects/chat/Message'
import { MessageSeqSchema } from '../../objects/chat/MessageSeq'
import { MoveTicketSchema } from '../../objects/world/apiTypes/MoveTicket'
import { MoveToRequestSchema } from '../../objects/world/apiTypes/MoveToRequest'
import { OtherRequestSchema } from '../../objects/social/apiTypes/OtherRequest'
import { OwnerAskSchema } from '../../objects/agent/OwnerAsk'
import { PairingCodeIssuedSchema } from '../../objects/identity/apiTypes/PairingCodeIssued'
import { PlayerCardSchema } from '../../objects/profile/PlayerCard'
import { PromoteRequestSchema } from '../../objects/social/apiTypes/PromoteRequest'
import { ReadRequestSchema } from '../../objects/chat/apiTypes/ReadRequest'
import { RegisterRequestSchema } from '../../objects/identity/apiTypes/RegisterRequest'
import { RelationsSchema } from '../../objects/social/apiTypes/Relations'
import { RepelRequestSchema } from '../../objects/world/apiTypes/RepelRequest'
import { RepelResultSchema } from '../../objects/world/apiTypes/RepelResult'
import { ReportRequestSchema } from '../../objects/community/apiTypes/ReportRequest'
import { RequestsSchema } from '../../objects/social/apiTypes/Requests'
import { RespondRequestSchema } from '../../objects/social/apiTypes/RespondRequest'
import { SaveAsGroupRequestSchema } from '../../objects/social/apiTypes/SaveAsGroupRequest'
import { SelfStatusSchema } from '../../objects/world/SelfStatus'
import { SendRequestSchema } from '../../objects/chat/apiTypes/SendRequest'
import { SkinSchema } from '../../objects/profile/Skin'
import { StoredAgentSettingsSchema } from '../../objects/agent/StoredAgentSettings'
import { TeleportRequestSchema } from '../../objects/world/apiTypes/TeleportRequest'
import { UsePortalRequestSchema } from '../../objects/world/apiTypes/UsePortalRequest'
import { WorldInfoSchema } from '../../objects/world/apiTypes/WorldInfo'

function unique<T>(rows: readonly T[], key: (row: T) => string): boolean {
  return new Set(rows.map(key)).size === rows.length
}

export type Validator = z.ZodType<unknown, z.ZodTypeDef, unknown>
function endpoint<I extends Validator | null, O extends Validator | null, P extends boolean>(
  method: 'GET' | 'POST' | 'PUT', path: string, input: I, output: O, pilot: P
) {
  return Object.freeze({ method, path, input, output, pilot })
}

// null 分别表示无业务输入和无正文的 204 响应。
export const routes = Object.freeze({
  Acquaint: endpoint('POST', '/api/v1/social/friend/acquaint', AcquaintRequestSchema, InvitationSchema, false),
  AnswerAsk: endpoint('POST', '/api/v1/agent/asks/answer', AskAnswerRequestSchema, null, false),
  Block: endpoint('POST', '/api/v1/social/block', OtherRequestSchema, null, false),
  BrowseDirectory: endpoint('GET', '/api/v1/profile/directory', z.object({
  after: HandleSchema.optional(),
  q: DirectorySearchTermSchema.optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)), DirectoryPageSchema, false),
  ChangeSkin: endpoint('PUT', '/api/v1/profile/card/skin', ChangeSkinRequestSchema, PlayerCardSchema, false),
  ClearHistory: endpoint('POST', '/api/v1/chat/clear', ClearRequestSchema, ClearResultSchema, false),
  CreateCircle: endpoint('POST', '/api/v1/social/circle/create', CircleCreateRequestSchema, CircleSchema, false),
  DecideProposal: endpoint('POST', '/api/v1/agent/proposals/decide', CardProposalDecisionSchema, null, false),
  DismissMissed: endpoint('POST', '/api/v1/social/requests/dismiss-missed', DismissMissedRequestSchema, null, false),
  EnterWorld: endpoint('POST', '/api/v1/world/enter', EnterWorldRequestSchema, AgentGateSchema, true),
  GetAgentLink: endpoint('GET', '/api/v1/identity/agent', null, AgentLinkSchema, false),
  GetAsks: endpoint('GET', '/api/v1/agent/asks', null, z.array(OwnerAskSchema).max(5).readonly().refine(rows => unique(rows, row => row.id) &&
      rows.every((row, i) => i === 0 || (rows[i - 1]?.askedAt ?? '') <= row.askedAt)), false),
  GetAtlas: endpoint('GET', '/api/v1/world/atlas', null, AtlasSnapshotSchema, false),
  GetCard: endpoint('GET', '/api/v1/profile/card/{accountId}', z.object({
  accountId: AccountIdSchema
}).strict(), PlayerCardSchema, false),
  GetCrowds: endpoint('GET', '/api/v1/community/crowds', null, CrowdMapSchema, false),
  GetGate: endpoint('GET', '/api/v1/agent/gate', null, AgentGateSchema, false),
  GetGlobalChat: endpoint('GET', '/api/v1/community/chat', z.object({
  after: GlobalLineIdSchema.optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)), GlobalChatPageSchema, false),
  GetHistory: endpoint('GET', '/api/v1/chat/history', z.object({
  conversation: ConversationIdSchema,
  before: MessageSeqSchema.optional(),
  limit: z.number().finite().int().min(1).max(50).optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)), z.array(MessageSchema).max(50).readonly(), false),
  GetInbox: endpoint('GET', '/api/v1/chat/inbox', null, z.array(InboxEntrySchema).readonly().refine(rows => unique(rows, row => row.conversation)), false),
  GetLanInfo: endpoint('GET', '/api/v1/lan/info', null, LanInfoSchema, false),
  GetMe: endpoint('GET', '/api/v1/identity/me', null, ActorSchema, false),
  GetNearbyCircles: endpoint('GET', '/api/v1/social/circle/nearby', null, z.array(CircleSchema).readonly().refine(rows => unique(rows, row => row.id) &&
      rows.every(row => row.scene === rows[0]?.scene && row.phase.kind !== 'Dissolved')), false),
  GetProposals: endpoint('GET', '/api/v1/agent/proposals', null, z.array(CardProposalSchema).readonly().refine(rows => unique(rows, row => row.id)), false),
  GetRelations: endpoint('GET', '/api/v1/social/relations', null, RelationsSchema, false),
  GetRequests: endpoint('GET', '/api/v1/social/requests', null, RequestsSchema, false),
  GetSettings: endpoint('GET', '/api/v1/agent/settings', null, StoredAgentSettingsSchema, false),
  GetWorldInfo: endpoint('GET', '/api/v1/world/info', null, WorldInfoSchema, false),
  InviteGroup: endpoint('POST', '/api/v1/social/group/invite', GroupInviteRequestSchema, InvitationSchema, false),
  IssuePairingCode: endpoint('POST', '/api/v1/identity/pairing-code', null, PairingCodeIssuedSchema, false),
  JoinCircle: endpoint('POST', '/api/v1/social/circle/join', CircleMembershipRequestSchema, CircleSchema, false),
  LeaveCircle: endpoint('POST', '/api/v1/social/circle/leave', CircleMembershipRequestSchema, null, false),
  LeaveGroup: endpoint('POST', '/api/v1/social/group/leave', LeaveGroupRequestSchema, null, false),
  LeaveWorld: endpoint('POST', '/api/v1/world/leave', LeaveWorldRequestSchema, AgentGateSchema, true),
  ListSkins: endpoint('GET', '/api/v1/profile/skins', null, z.array(SkinSchema).readonly().refine(rows => unique(rows, row => row.id) && rows.some(row => row.id === 'default')), false),
  Login: endpoint('POST', '/api/v1/identity/login', LoginRequestSchema, ActorSchema, false),
  Logout: endpoint('POST', '/api/v1/identity/logout', null, null, false),
  MarkRead: endpoint('POST', '/api/v1/chat/read', ReadRequestSchema, null, false),
  MoveTo: endpoint('POST', '/api/v1/world/move-to', MoveToRequestSchema, MoveTicketSchema, true),
  Promote: endpoint('POST', '/api/v1/social/friend/promote', PromoteRequestSchema, InvitationSchema, false),
  ProposeCard: endpoint('POST', '/api/v1/agent/proposal', CardProposalRequestSchema, CardProposalSchema, false),
  PutCard: endpoint('PUT', '/api/v1/profile/card', CardFaceChangeSchema, PlayerCardSchema, false),
  PutSettings: endpoint('PUT', '/api/v1/agent/settings', AgentSettingsSchema, StoredAgentSettingsSchema, false),
  Register: endpoint('POST', '/api/v1/identity/register', RegisterRequestSchema, ActorSchema, false),
  RemoveFriend: endpoint('POST', '/api/v1/social/friend/remove', OtherRequestSchema, null, false),
  RenameCircle: endpoint('POST', '/api/v1/social/circle/rename', CircleRenameRequestSchema, CircleSchema, false),
  Repel: endpoint('POST', '/api/v1/world/repel', RepelRequestSchema, RepelResultSchema, true),
  Report: endpoint('POST', '/api/v1/community/report', ReportRequestSchema, null, false),
  RespondFriend: endpoint('POST', '/api/v1/social/friend/respond', RespondRequestSchema, RelationsSchema, false),
  RespondGroup: endpoint('POST', '/api/v1/social/group/respond', GroupRespondRequestSchema, GroupSchema, false),
  RevokeAgent: endpoint('POST', '/api/v1/identity/agent/revoke', null, null, false),
  SaveAsGroup: endpoint('POST', '/api/v1/social/circle/save-as-group', SaveAsGroupRequestSchema, GroupSchema, false),
  SayGlobal: endpoint('POST', '/api/v1/community/chat', GlobalTextByJSONSchema, GlobalLineSchema, false),
  Send: endpoint('POST', '/api/v1/chat/send', SendRequestSchema, MessageSchema, false),
  SetDelegation: endpoint('POST', '/api/v1/world/delegation', DelegationRequestSchema, AgentGateSchema, false),
  Teleport: endpoint('POST', '/api/v1/world/teleport', TeleportRequestSchema, SelfStatusSchema, true),
  Unblock: endpoint('POST', '/api/v1/social/unblock', OtherRequestSchema, null, false),
  UsePortal: endpoint('POST', '/api/v1/world/portal', UsePortalRequestSchema, SelfStatusSchema, true)
})
