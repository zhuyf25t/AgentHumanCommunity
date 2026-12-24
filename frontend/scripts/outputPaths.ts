import { posix } from 'node:path'
import type { BrowserOperation } from './BrowserOperation'

// 调用类进 apis，公开模型进 objects，请求和响应专用模型进 apiTypes。服务归属还要核对契约标签。
const groups: readonly [string, string][] = [
  ['apis/agent', 'AnswerAskAPI DecideProposalAPI GetAsksAPI GetGateAPI GetProposalsAPI GetSettingsAPI ProposeCardAPI PutSettingsAPI'],
  ['objects/agent', 'AgentSettings AskId AutoAccept CardProposal CardProposalId CircleRate GreetRate OwnerAsk ReplyScope ReportPolicy StoredAgentSettings'],
  ['objects/agent/apiTypes', 'AskAnswerRequest CardProposalDecision CardProposalRequest ChoiceIndex'],
  ['apis/chat', 'ClearHistoryAPI GetHistoryAPI GetInboxAPI MarkReadAPI SendAPI'],
  ['objects/chat', 'Author ChatEvent ConversationId ConversationKind Message MessageBody MessageSeq RiskFlag'],
  ['objects/chat/apiTypes', 'ClearRequest ClearResult InboxEntry ReadRequest SendRequest'],
  ['apis/community', 'GetCrowdsAPI GetGlobalChatAPI ReportAPI SayGlobalAPI'],
  ['objects/community', 'Crowd GlobalLine GlobalLineId GlobalSpeechGate GlobalText'],
  ['objects/community/apiTypes', 'CrowdMap GlobalChatPage GlobalTextByJSON ReportRequest'],
  ['apis/identity', 'GetAgentLinkAPI GetMeAPI IssuePairingCodeAPI LoginAPI LogoutAPI RegisterAPI RevokeAgentAPI'],
  ['objects/identity', 'Account AccountId Actor ActorKind Email Handle PairingCode Password'],
  ['objects/identity/apiTypes', 'AgentLink LoginRequest PairingCodeIssued RegisterRequest'],
  ['apis/profile', 'BrowseDirectoryAPI ChangeSkinAPI GetCardAPI ListSkinsAPI PutCardAPI'],
  ['objects/profile', 'CardAbout CardBio CardFace CardPatch DisplayName FieldChange FieldChangeCardBio FieldChangeDisplayName FieldChangeListInterestTag FieldChangeOptionCardAbout InterestTag PlayerCard Skin SkinId'],
  ['objects/profile/apiTypes', 'CardFaceChange ChangeSkinRequest DirectoryPage DirectorySearchTerm'],
  ['objects/realtime', 'Event PilotLeaseId TabRole'],
  ['objects/realtime/apiTypes', 'ClientFrame ServerFrame'],
  ['apis/social', 'AcquaintAPI BlockAPI CreateCircleAPI DismissMissedAPI GetNearbyCirclesAPI GetRelationsAPI GetRequestsAPI InviteGroupAPI JoinCircleAPI LeaveCircleAPI LeaveGroupAPI PromoteAPI RemoveFriendAPI RenameCircleAPI RespondFriendAPI RespondGroupAPI SaveAsGroupAPI UnblockAPI'],
  ['objects/social', 'ChannelName Circle CircleId CirclePhase FriendInvitationSubject FriendTier Friendship Group GroupId GroupPhase Invitation InvitationSubject PromoteProgress SocialEvent'],
  ['objects/social/apiTypes', 'AcquaintRequest CircleCreateRequest CircleRenameRequest CircleMembershipRequest DismissMissedRequest GroupInviteRequest LeaveGroupRequest GroupRespondRequest MissedRequest OtherRequest PromoteRequest Relations Requests RespondRequest SaveAsGroupRequest'],
  ['apis/system', 'GetLanInfoAPI'],
  ['objects/system', 'CommandError ConflictReason ForbiddenReason IdempotencyKey ReleaseId Timestamp'],
  ['objects/system/apiTypes', 'ArtIndex LanInfo'],
  ['apis/world', 'EnterWorldAPI GetAtlasAPI GetWorldInfoAPI LeaveWorldAPI MoveToAPI RepelAPI SetDelegationAPI TeleportAPI UsePortalAPI'],
  ['objects/world', 'AgentGate AvatarView Blocker Controller Facing GameRules Hp MapMeta Mp Presence Route SceneId SelfStatus Tile WalkInput WalkSeq WorldEvent AvatarRevision ZoneId'],
  ['objects/world/apiTypes', 'AtlasSnapshot ControlChoice DelegationRequest EnterWorldRequest LeaveWorldRequest MoveTicket MoveToRequest PortalBrief RepelRequest RepelResult TeleportRequest UsePortalRequest WorldInfo ZoneCount'],
]

const byName = new Map<string, string>()
for (const [folder, names] of groups) {
  for (const name of names.split(' ')) {
    if (byName.has(name)) throw new Error(`重复分组 ${name}`)
    byName.set(name, `src/${folder}/${name}.ts`)
  }
}

export const operationsPath = 'src/system/api/operations.ts'
export const marker = '// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。'

export function modelPath(name: string): string {
  const path = byName.get(name)
  if (!path?.startsWith('src/objects/')) throw new Error(`未登记模型 ${name}`)
  return path
}

export function objectPath(service: string, name: string): string {
  const path = modelPath(name)
  if (!path.startsWith(`src/objects/${service}/`)) {
    throw new Error(`${name} 的 x-service 与 ${path} 不符`)
  }
  return path
}

export function callerPath(operation: BrowserOperation): string {
  const name = `${operation.operationId}API`
  const path = byName.get(name)
  if (!path?.startsWith(`src/apis/${operation.service}/`)) {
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
