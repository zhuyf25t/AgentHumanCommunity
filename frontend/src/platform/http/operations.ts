// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../apis/identity/objects/AccountId'
import { AcquaintRequestSchema } from '../../apis/social/objects/apiTypes/friends/AcquaintRequest'
import { ActorSchema } from '../../apis/identity/objects/Actor'
import { AgentGateSchema } from '../../apis/world/objects/control/AgentGate'
import { AgentLinkSchema } from '../../apis/identity/objects/apiTypes/AgentLink'
import { AgentSettingsSchema } from '../../apis/agent/objects/settings/AgentSettings'
import { AskAnswerRequestSchema } from '../../apis/agent/objects/apiTypes/owner/AskAnswerRequest'
import { AtlasSnapshotSchema } from '../../apis/world/objects/apiTypes/campus/AtlasSnapshot'
import { CardFaceChangeSchema } from '../../apis/profile/objects/apiTypes/CardFaceChange'
import { CardProposalSchema } from '../../apis/agent/objects/owner/CardProposal'
import { CardProposalDecisionSchema } from '../../apis/agent/objects/apiTypes/owner/CardProposalDecision'
import { CardProposalRequestSchema } from '../../apis/agent/objects/apiTypes/owner/CardProposalRequest'
import { ChangeSkinRequestSchema } from '../../apis/profile/objects/apiTypes/ChangeSkinRequest'
import { CircleSchema } from '../../apis/social/objects/circles/Circle'
import { CircleCreateRequestSchema } from '../../apis/social/objects/apiTypes/circles/CircleCreateRequest'
import { CircleInviteRequestSchema } from '../../apis/social/objects/apiTypes/circles/CircleInviteRequest'
import { CircleOpennessRequestSchema } from '../../apis/social/objects/apiTypes/circles/CircleOpennessRequest'
import { CircleRenameRequestSchema } from '../../apis/social/objects/apiTypes/circles/CircleRenameRequest'
import { CircleRequestSchema } from '../../apis/social/objects/apiTypes/circles/CircleRequest'
import { CircleRespondRequestSchema } from '../../apis/social/objects/apiTypes/circles/CircleRespondRequest'
import { ClearRequestSchema } from '../../apis/chat/objects/apiTypes/ClearRequest'
import { ClearResultSchema } from '../../apis/chat/objects/apiTypes/ClearResult'
import { CommunityInfoSchema } from '../../apis/community/objects/apiTypes/CommunityInfo'
import { ConversationIdSchema } from '../../apis/chat/objects/ConversationId'
import { CrowdMapSchema } from '../../apis/community/objects/apiTypes/CrowdMap'
import { DelegationRequestSchema } from '../../apis/world/objects/apiTypes/control/DelegationRequest'
import { DirectoryPageSchema } from '../../apis/profile/objects/apiTypes/DirectoryPage'
import { DirectorySearchTermSchema } from '../../apis/profile/objects/apiTypes/DirectorySearchTerm'
import { DismissMissedRequestSchema } from '../../apis/social/objects/apiTypes/requests/DismissMissedRequest'
import { EnterWorldRequestSchema } from '../../apis/world/objects/apiTypes/campus/EnterWorldRequest'
import { GlobalChatPageSchema } from '../../apis/community/objects/apiTypes/GlobalChatPage'
import { GlobalEpochSchema } from '../../apis/community/objects/global/GlobalEpoch'
import { GlobalLineSchema } from '../../apis/community/objects/global/GlobalLine'
import { GlobalSaySchema } from '../../apis/community/objects/apiTypes/GlobalSay'
import { GroupSchema } from '../../apis/social/objects/groups/Group'
import { GroupInviteRequestSchema } from '../../apis/social/objects/apiTypes/groups/GroupInviteRequest'
import { GroupRequestSchema } from '../../apis/social/objects/apiTypes/groups/GroupRequest'
import { GroupRespondRequestSchema } from '../../apis/social/objects/apiTypes/groups/GroupRespondRequest'
import { HandleSchema } from '../../apis/identity/objects/Handle'
import { InboxEntrySchema } from '../../apis/chat/objects/apiTypes/InboxEntry'
import { InvitationSchema } from '../../apis/social/objects/invitations/Invitation'
import { LanInfoSchema } from '../../apis/system/objects/apiTypes/LanInfo'
import { LeaveWorldRequestSchema } from '../../apis/world/objects/apiTypes/campus/LeaveWorldRequest'
import { LoginRequestSchema } from '../../apis/identity/objects/apiTypes/LoginRequest'
import { MessageSchema } from '../../apis/chat/objects/messages/Message'
import { MessageSeqSchema } from '../../apis/chat/objects/MessageSeq'
import { MoveTicketSchema } from '../../apis/world/objects/apiTypes/movement/MoveTicket'
import { MoveToRequestSchema } from '../../apis/world/objects/apiTypes/movement/MoveToRequest'
import { OtherRequestSchema } from '../../apis/social/objects/apiTypes/friends/OtherRequest'
import { OwnerAskSchema } from '../../apis/agent/objects/owner/OwnerAsk'
import { PairingCodeIssuedSchema } from '../../apis/identity/objects/apiTypes/PairingCodeIssued'
import { PlayerCardSchema } from '../../apis/profile/objects/PlayerCard'
import { PromoteRequestSchema } from '../../apis/social/objects/apiTypes/friends/PromoteRequest'
import { ReadRequestSchema } from '../../apis/chat/objects/apiTypes/ReadRequest'
import { RegisterRequestSchema } from '../../apis/identity/objects/apiTypes/RegisterRequest'
import { RelationsSchema } from '../../apis/social/objects/apiTypes/Relations'
import { RepelRequestSchema } from '../../apis/world/objects/apiTypes/control/RepelRequest'
import { RepelResultSchema } from '../../apis/world/objects/apiTypes/control/RepelResult'
import { ReportRequestSchema } from '../../apis/community/objects/apiTypes/ReportRequest'
import { RequestsSchema } from '../../apis/social/objects/apiTypes/requests/Requests'
import { RespondRequestSchema } from '../../apis/social/objects/apiTypes/friends/RespondRequest'
import { SaveAsGroupRequestSchema } from '../../apis/social/objects/apiTypes/groups/SaveAsGroupRequest'
import { SelfStatusSchema } from '../../apis/world/objects/avatars/SelfStatus'
import { SendRequestSchema } from '../../apis/chat/objects/apiTypes/SendRequest'
import { SkinSchema } from '../../apis/profile/objects/skins/Skin'
import { StoredAgentSettingsSchema } from '../../apis/agent/objects/settings/StoredAgentSettings'
import { TeleportRequestSchema } from '../../apis/world/objects/apiTypes/movement/TeleportRequest'
import { UsePortalRequestSchema } from '../../apis/world/objects/apiTypes/campus/UsePortalRequest'
import { VisibilitySchema } from '../../apis/community/objects/apiTypes/Visibility'
import { WorldInfoSchema } from '../../apis/world/objects/apiTypes/campus/WorldInfo'
import { GlobalSeqSchema } from '../../apis/community/objects/global/GlobalLine'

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
  GetCommunityInfo: endpoint('GET', '/api/v1/community/info', null, CommunityInfoSchema, false),
  GetCrowds: endpoint('GET', '/api/v1/community/crowds', null, CrowdMapSchema, false),
  GetGate: endpoint('GET', '/api/v1/agent/gate', null, AgentGateSchema, false),
  GetGlobalChat: endpoint('GET', '/api/v1/community/chat', z.object({
  after: z.number().finite().int().min(0).max(9007199254740991).pipe(z.union([z.literal(0), GlobalSeqSchema])).optional(),
  epoch: GlobalEpochSchema.optional()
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
  InviteCircle: endpoint('POST', '/api/v1/social/circle/invite', CircleInviteRequestSchema, InvitationSchema, false),
  InviteGroup: endpoint('POST', '/api/v1/social/group/invite', GroupInviteRequestSchema, InvitationSchema, false),
  IssuePairingCode: endpoint('POST', '/api/v1/identity/pairing-code', null, PairingCodeIssuedSchema, false),
  JoinCircle: endpoint('POST', '/api/v1/social/circle/join', CircleRequestSchema, CircleSchema, false),
  LeaveCircle: endpoint('POST', '/api/v1/social/circle/leave', CircleRequestSchema, null, false),
  LeaveGroup: endpoint('POST', '/api/v1/social/group/leave', GroupRequestSchema, null, false),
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
  RespondCircle: endpoint('POST', '/api/v1/social/circle/respond', CircleRespondRequestSchema, CircleSchema, false),
  RespondFriend: endpoint('POST', '/api/v1/social/friend/respond', RespondRequestSchema, RelationsSchema, false),
  RespondGroup: endpoint('POST', '/api/v1/social/group/respond', GroupRespondRequestSchema, GroupSchema, false),
  RevokeAgent: endpoint('POST', '/api/v1/identity/agent/revoke', null, null, false),
  SaveAsGroup: endpoint('POST', '/api/v1/social/circle/save-as-group', SaveAsGroupRequestSchema, GroupSchema, false),
  SayGlobal: endpoint('POST', '/api/v1/community/chat', GlobalSaySchema, GlobalLineSchema, false),
  Send: endpoint('POST', '/api/v1/chat/send', SendRequestSchema, MessageSchema, false),
  SetDelegation: endpoint('POST', '/api/v1/world/delegation', DelegationRequestSchema, AgentGateSchema, false),
  SetOpenness: endpoint('POST', '/api/v1/social/circle/openness', CircleOpennessRequestSchema, CircleSchema, false),
  SetVisibility: endpoint('PUT', '/api/v1/community/visibility', VisibilitySchema, VisibilitySchema, false),
  Teleport: endpoint('POST', '/api/v1/world/teleport', TeleportRequestSchema, SelfStatusSchema, true),
  Unblock: endpoint('POST', '/api/v1/social/unblock', OtherRequestSchema, null, false),
  UsePortal: endpoint('POST', '/api/v1/world/portal', UsePortalRequestSchema, SelfStatusSchema, true)
})
