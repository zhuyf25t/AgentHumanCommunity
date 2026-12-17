import { posix } from 'node:path'
import type { BrowserOperation } from './BrowserOperation'

// 分组只描述前端目录，服务归属同时须与契约中的标签一致。
const groups: readonly [string, string][] = [
  ['agent', 'GetGateAPI'],
  ['agent/asks', 'AnswerAskAPI GetAsksAPI'],
  ['agent/objects/apiTypes/owner', 'AskAnswerRequest CardProposalDecision CardProposalRequest ChoiceIndex'],
  ['agent/objects/owner', 'AskId CardProposal CardProposalId OwnerAsk'],
  ['agent/objects/settings', 'AgentSettings AutoAccept CircleRate GreetRate InjectionPolicy ReplyScope ReportPolicy StoredAgentSettings TokenBudget'],
  ['agent/proposals', 'DecideProposalAPI GetProposalsAPI ProposeCardAPI'],
  ['agent/settings', 'GetSettingsAPI PutSettingsAPI'],
  ['chat', 'ClearHistoryAPI GetHistoryAPI GetInboxAPI MarkReadAPI SendAPI'],
  ['chat/objects', 'ChatEvent ConversationId MessageSeq'],
  ['chat/objects/apiTypes', 'ClearRequest ClearResult InboxEntry ReadRequest SendRequest'],
  ['chat/objects/conversations', 'ConversationKind'],
  ['chat/objects/messages', 'Author Message MessageBody RiskFlag'],
  ['community', 'GetCommunityInfoAPI'],
  ['community/crowds', 'GetCrowdsAPI SetVisibilityAPI'],
  ['community/global', 'GetGlobalChatAPI SayGlobalAPI'],
  ['community/objects', 'Crowd'],
  ['community/objects/apiTypes', 'CommunityInfo CrowdMap GlobalChatPage GlobalSay ReportRequest Visibility'],
  ['community/objects/global', 'GlobalEpoch GlobalLine GlobalSpeechGate GlobalText'],
  ['community/reports', 'ReportAPI'],
  ['identity/objects', 'Account AccountId Actor ActorKind Email Handle'],
  ['identity/objects/apiTypes', 'AgentLink LoginRequest PairingCodeIssued RegisterRequest'],
  ['identity/objects/credentials', 'Password'],
  ['identity/objects/pairing', 'PairingCode'],
  ['identity/pairing', 'GetAgentLinkAPI IssuePairingCodeAPI RevokeAgentAPI'],
  ['identity/sessions', 'GetMeAPI LoginAPI LogoutAPI RegisterAPI'],
  ['profile', 'BrowseDirectoryAPI GetCardAPI PutCardAPI'],
  ['profile/objects', 'CardFace CardPatch FieldChange PlayerCard FieldChangeDisplayName FieldChangeCardBio FieldChangeListInterestTag FieldChangeOptionCardAbout'],
  ['profile/objects/apiTypes', 'CardFaceChange ChangeSkinRequest DirectoryPage DirectorySearchTerm'],
  ['profile/objects/fields', 'CampusIdentity CardAbout CardBio College DisplayName InterestTag'],
  ['profile/objects/skins', 'Skin SkinId'],
  ['profile/skins', 'ChangeSkinAPI ListSkinsAPI'],
  ['realtime/objects', 'Event PilotLeaseId TabRole'],
  ['realtime/objects/apiTypes', 'ClientFrame ServerFrame'],
  ['social/circles', 'CreateCircleAPI GetNearbyCirclesAPI InviteCircleAPI JoinCircleAPI LeaveCircleAPI RenameCircleAPI RespondCircleAPI SetOpennessAPI'],
  ['social/friends', 'AcquaintAPI BlockAPI PromoteAPI RemoveFriendAPI RespondFriendAPI UnblockAPI'],
  ['social/groups', 'InviteGroupAPI LeaveGroupAPI RespondGroupAPI SaveAsGroupAPI'],
  ['social/objects', 'ChannelName SocialEvent'],
  ['social/objects/apiTypes', 'Relations'],
  ['social/objects/apiTypes/circles', 'CircleCreateRequest CircleInviteRequest CircleOpennessRequest CircleRenameRequest CircleRequest CircleRespondRequest'],
  ['social/objects/apiTypes/friends', 'AcquaintRequest OtherRequest PromoteRequest RespondRequest'],
  ['social/objects/apiTypes/groups', 'GroupInviteRequest GroupRequest GroupRespondRequest SaveAsGroupRequest'],
  ['social/objects/apiTypes/requests', 'DismissMissedRequest MissedRequest Requests'],
  ['social/objects/circles', 'Circle CircleId CirclePhase Openness'],
  ['social/objects/friends', 'Friendship FriendTier PromoteProgress'],
  ['social/objects/groups', 'Group GroupId GroupPhase'],
  ['social/objects/invitations', 'FriendInvitationSubject Invitation InvitationSubject'],
  ['social/requests', 'DismissMissedAPI GetRelationsAPI GetRequestsAPI'],
  ['system', 'GetLanInfoAPI'],
  ['system/objects', 'CommandError ConflictReason ForbiddenReason IdempotencyKey ReleaseId Timestamp'],
  ['system/objects/apiTypes', 'ArtIndex LanInfo'],
  ['world/campus', 'EnterWorldAPI GetAtlasAPI GetWorldInfoAPI LeaveWorldAPI UsePortalAPI'],
  ['world/control', 'SetDelegationAPI'],
  ['world/movement', 'MoveToAPI RepelAPI TeleportAPI'],
  ['world/objects', 'GameRules Tile WorldEvent WorldRevision'],
  ['world/objects/apiTypes/campus', 'AtlasSnapshot EnterWorldRequest LeaveWorldRequest PortalBrief UsePortalRequest WorldInfo ZoneCount'],
  ['world/objects/apiTypes/control', 'ControlChoice DelegationRequest RepelRequest RepelResult'],
  ['world/objects/apiTypes/movement', 'MoveTicket MoveToRequest TeleportRequest'],
  ['world/objects/avatars', 'AvatarView Hp Mp SelfStatus'],
  ['world/objects/campus', 'MapMeta SceneId ZoneId'],
  ['world/objects/control', 'AgentGate Blocker Controller Presence'],
  ['world/objects/movement', 'Facing Route WalkInput WalkSeq'],
]

const byName = new Map<string, string>()
for (const [folder, names] of groups) {
  for (const name of names.split(' ')) {
    if (byName.has(name)) throw new Error(`重复分组 ${name}`)
    byName.set(name, `src/apis/${folder}/${name}.ts`)
  }
}

export const operationsPath = 'src/platform/http/operations.ts'
export const marker = '// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。'

export function modelPath(name: string): string {
  const path = byName.get(name)
  if (!path?.includes('/objects/')) throw new Error(`未登记模型 ${name}`)
  return path
}

export function objectPath(service: string, name: string): string {
  const path = modelPath(name)
  if (!path.startsWith(`src/apis/${service}/objects/`)) {
    throw new Error(`${name} 的 x-service 与 ${path} 不符`)
  }
  return path
}

export function callerPath(operation: BrowserOperation): string {
  const name = `${operation.operationId}API`
  const path = byName.get(name)
  if (!path?.startsWith(`src/apis/${operation.service}/`) || path.includes('/objects/')) {
    throw new Error(`未登记调用或服务标签不符 ${operation.service}/${name}`)
  }
  return path
}

export function relativeImport(from: string, to: string): string {
  const name = posix.relative(posix.dirname(from), to.replace(/\.ts$/, ''))
  return name.startsWith('.') ? name : './' + name
}

export function validatePaths(paths: readonly string[]): void {
  const seen = new Set<string>()
  for (const path of paths) {
    const key = path.toLowerCase()
    if (seen.has(key)) throw new Error(`文件名冲突 ${path}`)
    if (path !== operationsPath && byName.get(posix.basename(path, '.ts')) !== path) {
      throw new Error(`禁止写入未登记目标 ${path}`)
    }
    seen.add(key)
  }
}
