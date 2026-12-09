export type { Actor, CommandError, GameRules, MapMeta, Tile, WorldInfo } from "../generated/models";
export {
  getApiV1IdentityMe200Response as ActorSchema,
  getApiV1WorldInfoDefaultResponse as CommandErrorSchema,
  getApiV1WorldInfo200Response as WorldInfoSchema,
} from "../generated/validators";
export type { AgentGate, Blocker, ClientFrame, ServerFrame, TabRole } from "../generated/ws/models";
export { clientFrameResponse as ClientFrameSchema, serverFrameResponse as ServerFrameSchema } from "../generated/ws/validators";

export type { RegisterRequest, LoginRequest } from "../generated/models";
export {
  postApiV1IdentityRegisterBody as RegisterRequestSchema,
  postApiV1IdentityLoginBody as LoginRequestSchema,
} from "../generated/validators";

export type { CardFace, PlayerCard, DirectoryPage, Sprite, CampusTitle, Grade } from "../generated/models";
export {
  putApiV1ProfileCardBody as CardFaceSchema,
  getApiV1ProfileCardAccountid200Response as PlayerCardSchema,
  getApiV1ProfileDirectory200Response as DirectoryPageSchema,
} from "../generated/validators";

export type { SelfStatus, AvatarView, Facing, MoveTicket, TeleportRequest } from "../generated/models";
export {
  postApiV1WorldMoveTo200Response as MoveTicketSchema,
  postApiV1WorldTeleportBody as TeleportRequestSchema,
  postApiV1WorldTeleport200Response as SelfStatusSchema,
} from "../generated/validators";

export type {
  Relations, Friendship, FriendTier, Invitation, InvitationSubject,
  InboxEntry, Message, Author, ConversationKind, RiskFlag,
  SendRequest, ReadRequest, AcquaintRequest, PromoteRequest, RespondRequest, OtherRequest,
} from "../generated/models";
export {
  getApiV1SocialRelations200Response as RelationsSchema,
  postApiV1SocialFriendAcquaint200Response as InvitationSchema,
  getApiV1ChatInbox200Response as InboxSchema,
  getApiV1ChatHistory200Response as HistorySchema,
  postApiV1ChatSend200Response as MessageSchema,
  postApiV1ChatSendBody as SendRequestSchema,
  postApiV1SocialFriendAcquaintBody as AcquaintRequestSchema,
} from "../generated/validators";

export type {
  Circle, CirclePhase, Openness,
  CircleCreateRequest, CircleRespondRequest, CircleRequest, CircleRenameRequest, CircleOpennessRequest,
} from "../generated/models";
export {
  postApiV1SocialCircleCreate200Response as CircleSchema,
  getApiV1SocialCircleNearby200Response as NearbyCirclesSchema,
  postApiV1SocialCircleCreateBody as CircleCreateRequestSchema,
  postApiV1SocialCircleRenameBody as CircleRenameRequestSchema,
} from "../generated/validators";

export type { PairingCodeIssued, AgentLink } from "../generated/models";
export {
  postApiV1IdentityPairingCode200Response as PairingCodeIssuedSchema,
  getApiV1IdentityAgent200Response as AgentLinkSchema,
} from "../generated/validators";

export type { Presence, DelegationRequest, ActorKind, Controller } from "../generated/models";
export {
  postApiV1WorldDelegationBody as DelegationRequestSchema,
  postApiV1WorldDelegation200Response as AgentGateSchema,
} from "../generated/validators";

export type { Event, SocialEvent, ChatEvent, Relay } from "../generated/ws/models";

// 局域网同玩（062 / D-065）。
export type { LanInfo } from "../generated/models";
export { getApiV1LanInfo200Response as LanInfoSchema } from "../generated/validators";
// 永久群（058）。
export type { Group, GroupPhase } from "../generated/models";
export {
  postApiV1SocialCircleSaveAsGroup200Response as GroupSchema,
} from "../generated/validators";
// 清空聊天记录（主人反馈 2026-12-08）：只对自己生效。
export type { ClearRequest, ClearResult } from "../generated/models";
export { postApiV1ChatClear200Response as ClearResultSchema } from "../generated/validators";

// 请示主人（054）与请求收件箱（056）。
export type { OwnerAsk, AskAnswerRequest, Requests, MissedRequest } from "../generated/models";
export {
  getApiV1AgentAsks200Response as OwnerAskListSchema,
  getApiV1SocialRequests200Response as RequestsSchema,
} from "../generated/validators";

// M6.1：Agent 权利（问卷 E 部分）。人类在「我的 Agent」填，Agent 只读。
export type {
  AgentSettings, StoredAgentSettings, CircleRate, GreetRate, ReplyScope, ChatStyle, TokenBudget,
  InjectionPolicy, AutoAccept, ReportPolicy,
} from "../generated/models";
export {
  getApiV1AgentSettings200Response as StoredAgentSettingsSchema,
  putApiV1AgentSettingsBody as AgentSettingsSchema,
} from "../generated/validators";

// M6.2：Agent 的名片修改建议（主人一键同意或拒绝）。
export type { CardProposal, CardProposalDecision, CardProposalRequest } from "../generated/models";
export { getApiV1AgentProposals200Response as CardProposalListSchema } from "../generated/validators";
// M6.3 社区：全服聊天、举报、地图人群与隐身、邀请码注册。
export type { GlobalLine, GlobalChatPage, Crowd, CrowdMap, CommunityInfo } from "../generated/models";
export {
  getApiV1CommunityChat200Response as GlobalChatPageSchema,
  postApiV1CommunityChat200Response as GlobalLineSchema,
  getApiV1CommunityCrowds200Response as CrowdMapSchema,
  putApiV1CommunityVisibility200Response as VisibilitySchema,
  getApiV1CommunityInfo200Response as CommunityInfoSchema,
} from "../generated/validators";