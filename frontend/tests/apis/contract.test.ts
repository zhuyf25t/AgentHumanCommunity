import { it } from 'vitest'
import { responseSample } from './samples'
import assert from "node:assert/strict"
import type { Outcome } from '../../src/system/api/Outcome'
import { GetMeAPI } from '../../src/apis/identity/GetMeAPI'
import { RegisterAPI } from '../../src/apis/identity/RegisterAPI'
import { LoginAPI } from '../../src/apis/identity/LoginAPI'
import { LogoutAPI } from '../../src/apis/identity/LogoutAPI'
import { IssuePairingCodeAPI } from '../../src/apis/identity/IssuePairingCodeAPI'
import { RevokeAgentAPI } from '../../src/apis/identity/RevokeAgentAPI'
import { GetAgentLinkAPI } from '../../src/apis/identity/GetAgentLinkAPI'
import { GetWorldInfoAPI } from '../../src/apis/world/GetWorldInfoAPI'
import { TeleportAPI } from '../../src/apis/world/TeleportAPI'
import { MoveToAPI } from '../../src/apis/world/MoveToAPI'
import { RepelAPI } from '../../src/apis/world/RepelAPI'
import { SetDelegationAPI } from '../../src/apis/world/SetDelegationAPI'
import { GetCardAPI } from '../../src/apis/profile/GetCardAPI'
import { PutCardAPI } from '../../src/apis/profile/PutCardAPI'
import { BrowseDirectoryAPI } from '../../src/apis/profile/BrowseDirectoryAPI'
import { SendAPI } from '../../src/apis/chat/SendAPI'
import { GetHistoryAPI } from '../../src/apis/chat/GetHistoryAPI'
import { MarkReadAPI } from '../../src/apis/chat/MarkReadAPI'
import { GetInboxAPI } from '../../src/apis/chat/GetInboxAPI'
import { ClearHistoryAPI } from '../../src/apis/chat/ClearHistoryAPI'
import { SaveAsGroupAPI } from '../../src/apis/social/SaveAsGroupAPI'
import { RespondGroupAPI } from '../../src/apis/social/RespondGroupAPI'
import { InviteGroupAPI } from '../../src/apis/social/InviteGroupAPI'
import { LeaveGroupAPI } from '../../src/apis/social/LeaveGroupAPI'
import { GetRequestsAPI } from '../../src/apis/social/GetRequestsAPI'
import { DismissMissedAPI } from '../../src/apis/social/DismissMissedAPI'
import { GetRelationsAPI } from '../../src/apis/social/GetRelationsAPI'
import { AcquaintAPI } from '../../src/apis/social/AcquaintAPI'
import { PromoteAPI } from '../../src/apis/social/PromoteAPI'
import { RespondFriendAPI } from '../../src/apis/social/RespondFriendAPI'
import { RemoveFriendAPI } from '../../src/apis/social/RemoveFriendAPI'
import { BlockAPI } from '../../src/apis/social/BlockAPI'
import { UnblockAPI } from '../../src/apis/social/UnblockAPI'
import { CreateCircleAPI } from '../../src/apis/social/CreateCircleAPI'
import { JoinCircleAPI } from '../../src/apis/social/JoinCircleAPI'
import { LeaveCircleAPI } from '../../src/apis/social/LeaveCircleAPI'
import { RenameCircleAPI } from '../../src/apis/social/RenameCircleAPI'
import { GetNearbyCirclesAPI } from '../../src/apis/social/GetNearbyCirclesAPI'
import { GetGateAPI } from '../../src/apis/agent/GetGateAPI'
import { GetAsksAPI } from '../../src/apis/agent/GetAsksAPI'
import { AnswerAskAPI } from '../../src/apis/agent/AnswerAskAPI'
import { GetSettingsAPI } from '../../src/apis/agent/GetSettingsAPI'
import { PutSettingsAPI } from '../../src/apis/agent/PutSettingsAPI'
import { ProposeCardAPI } from '../../src/apis/agent/ProposeCardAPI'
import { GetProposalsAPI } from '../../src/apis/agent/GetProposalsAPI'
import { DecideProposalAPI } from '../../src/apis/agent/DecideProposalAPI'
import { GetGlobalChatAPI } from '../../src/apis/community/GetGlobalChatAPI'
import { SayGlobalAPI } from '../../src/apis/community/SayGlobalAPI'
import { ReportAPI } from '../../src/apis/community/ReportAPI'
import { GetCrowdsAPI } from '../../src/apis/community/GetCrowdsAPI'
import { GetLanInfoAPI } from '../../src/apis/system/GetLanInfoAPI'
import { GetAtlasAPI } from '../../src/apis/world/GetAtlasAPI'
import { EnterWorldAPI } from '../../src/apis/world/EnterWorldAPI'
import { LeaveWorldAPI } from '../../src/apis/world/LeaveWorldAPI'
import { ListSkinsAPI } from '../../src/apis/profile/ListSkinsAPI'
import { ChangeSkinAPI } from '../../src/apis/profile/ChangeSkinAPI'
import { UsePortalAPI } from '../../src/apis/world/UsePortalAPI'
import { AskAnswerRequestSchema } from '../../src/objects/agent/apiTypes/AskAnswerRequest'
import { CardProposalDecisionSchema } from '../../src/objects/agent/apiTypes/CardProposalDecision'
import { CardProposalRequestSchema } from '../../src/objects/agent/apiTypes/CardProposalRequest'
import { CardProposalSchema } from '../../src/objects/agent/CardProposal'
import { OwnerAskSchema } from '../../src/objects/agent/OwnerAsk'
import { agentSettingsDefaults } from '../../src/objects/agent/AgentSettings'
import { StoredAgentSettingsSchema } from '../../src/objects/agent/StoredAgentSettings'
import { ConversationIdSchema } from '../../src/objects/chat/ConversationId'
import { ClearRequestSchema } from '../../src/objects/chat/apiTypes/ClearRequest'
import { ClearResultSchema } from '../../src/objects/chat/apiTypes/ClearResult'
import { InboxEntrySchema } from '../../src/objects/chat/apiTypes/InboxEntry'
import { ReadRequestSchema } from '../../src/objects/chat/apiTypes/ReadRequest'
import { SendRequestSchema } from '../../src/objects/chat/apiTypes/SendRequest'
import { MessageSchema } from '../../src/objects/chat/Message'
import { CrowdMapSchema } from '../../src/objects/community/apiTypes/CrowdMap'
import { GlobalChatPageSchema } from '../../src/objects/community/apiTypes/GlobalChatPage'
import { GlobalTextByJSONSchema } from '../../src/objects/community/apiTypes/GlobalTextByJSON'
import { ReportRequestSchema } from '../../src/objects/community/apiTypes/ReportRequest'
import { GlobalLineIdSchema } from '../../src/objects/community/GlobalLineId'
import { GlobalLineSchema } from '../../src/objects/community/GlobalLine'
import { AccountIdSchema } from '../../src/objects/identity/AccountId'
import { ActorSchema } from '../../src/objects/identity/Actor'
import { AgentLinkSchema } from '../../src/objects/identity/apiTypes/AgentLink'
import { LoginRequestSchema } from '../../src/objects/identity/apiTypes/LoginRequest'
import { PairingCodeIssuedSchema } from '../../src/objects/identity/apiTypes/PairingCodeIssued'
import { RegisterRequestSchema } from '../../src/objects/identity/apiTypes/RegisterRequest'
import { PlayerCardSchema } from '../../src/objects/profile/PlayerCard'
import { CardFaceChangeSchema } from '../../src/objects/profile/apiTypes/CardFaceChange'
import { ChangeSkinRequestSchema } from '../../src/objects/profile/apiTypes/ChangeSkinRequest'
import { DirectoryPageSchema } from '../../src/objects/profile/apiTypes/DirectoryPage'
import { DirectorySearchTermSchema } from '../../src/objects/profile/apiTypes/DirectorySearchTerm'
import { SkinSchema } from '../../src/objects/profile/Skin'
import { PilotLeaseIdSchema } from '../../src/objects/realtime/PilotLeaseId'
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
import { RequestsSchema } from '../../src/objects/social/apiTypes/Requests'
import { CircleSchema } from '../../src/objects/social/Circle'
import { GroupSchema } from '../../src/objects/social/Group'
import { InvitationSchema } from '../../src/objects/social/Invitation'
import { IdempotencyKeySchema } from '../../src/objects/system/IdempotencyKey'
import { LanInfoSchema } from '../../src/objects/system/apiTypes/LanInfo'
import { AtlasSnapshotSchema } from '../../src/objects/world/apiTypes/AtlasSnapshot'
import { EnterWorldRequestSchema } from '../../src/objects/world/apiTypes/EnterWorldRequest'
import { LeaveWorldRequestSchema } from '../../src/objects/world/apiTypes/LeaveWorldRequest'
import { UsePortalRequestSchema } from '../../src/objects/world/apiTypes/UsePortalRequest'
import { WorldInfoSchema } from '../../src/objects/world/apiTypes/WorldInfo'
import { DelegationRequestSchema } from '../../src/objects/world/apiTypes/DelegationRequest'
import { RepelRequestSchema } from '../../src/objects/world/apiTypes/RepelRequest'
import { RepelResultSchema } from '../../src/objects/world/apiTypes/RepelResult'
import { MoveTicketSchema } from '../../src/objects/world/apiTypes/MoveTicket'
import { MoveToRequestSchema } from '../../src/objects/world/apiTypes/MoveToRequest'
import { TeleportRequestSchema } from '../../src/objects/world/apiTypes/TeleportRequest'
import { SelfStatusSchema } from '../../src/objects/world/SelfStatus'
import { AgentGateSchema } from '../../src/objects/world/AgentGate'

type Check = [
  { send(): Promise<Outcome<unknown>> },
  string, string, 200 | 204, unknown, boolean, unknown
]

// 每个操作真的创建请求。模拟正确与错误的响应，检查状态处理、凭证和实际序列化。
export async function runContractTests(): Promise<void> {
  const id = AccountIdSchema.parse('a2345678-1234-4234-9234-000000000001')
  const conversation = ConversationIdSchema.parse('a2345678-1234-4234-9234-000000000004')
  const lease = PilotLeaseIdSchema.parse('33333333-3333-4333-a333-333333333333')
  const key = IdempotencyKeySchema.parse('44444444-4444-4444-a444-444444444444')
  const expected = 'a'.repeat(32)
  const tile = { x: 3, y: 1 }
  const credentials = { email: 'alice@example.test', password: 'abcdefgh123' }
  const card = { displayName: 'Alice', skinId: 'default', bio: '', tags: [] }
  const name = 'Visitors'
  const circle = '55555555-5555-4555-a555-555555555555'
  const group = '66666666-6666-4666-a666-666666666666'
  const subject = { kind: 'Acquaint' }
  const pRegisterRequest = RegisterRequestSchema.parse({ ...credentials, handle: "alice" })
  const pLoginRequest = LoginRequestSchema.parse(credentials)
  const pTeleportRequest = TeleportRequestSchema.parse({ expected, target: tile })
  const pMoveToRequest = MoveToRequestSchema.parse({ expected, target: tile })
  const pRepelRequest = RepelRequestSchema.parse({ expected, target: id })
  const pDelegationRequest = DelegationRequestSchema.parse({ expected, choice: "Human" })
  const pCardFaceChange = CardFaceChangeSchema.parse({ before: card, after: { ...card, bio: "New" } })
  const pSendRequest = SendRequestSchema.parse({ conversation, body: "Hello", key })
  const pReadRequest = ReadRequestSchema.parse({ conversation, upTo: 3 })
  const pClearRequest = ClearRequestSchema.parse({ conversation, upTo: 3 })
  const pSaveAsGroupRequest = SaveAsGroupRequestSchema.parse({ circle, name })
  const pGroupRespondRequest = GroupRespondRequestSchema.parse({ group, accept: true })
  const pGroupInviteRequest = GroupInviteRequestSchema.parse({ group, to: id })
  const pLeaveGroupRequest = LeaveGroupRequestSchema.parse({ group })
  const pDismissMissedRequest = DismissMissedRequestSchema.parse({ from: id, subject })
  const pAcquaintRequest = AcquaintRequestSchema.parse({ to: id, key })
  const pPromoteRequest = PromoteRequestSchema.parse({ to: id })
  const pRespondRequest = RespondRequestSchema.parse({ from: id, subject, accept: true })
  const pOtherRequest = OtherRequestSchema.parse({ other: id })
  const pCircleCreateRequest = CircleCreateRequestSchema.parse({ name, key })
  const pCircleMembershipRequest = CircleMembershipRequestSchema.parse({ circle })
  const pCircleRenameRequest = CircleRenameRequestSchema.parse({ circle, name })
  const pAskAnswerRequest = AskAnswerRequestSchema.parse({ ask: id, choice: 1 })
  const pCardProposalRequest = CardProposalRequestSchema.parse({ patch: { bio: { before: "", after: "Updated" } }, note: "Update" })
  const pCardProposalDecision = CardProposalDecisionSchema.parse({ id, accept: true })
  const pGlobalTextByJSON = GlobalTextByJSONSchema.parse({ text: "Hello" })
  const pReportRequest = ReportRequestSchema.parse({ account: id, reason: "Reason" })
  const pEnterWorldRequest = EnterWorldRequestSchema.parse({ zoneId: "east", expected })
  const pLeaveWorldRequest = LeaveWorldRequestSchema.parse({ expected })
  const pChangeSkinRequest = ChangeSkinRequestSchema.parse({ expected: "default", skinId: "owl" })
  const pUsePortalRequest = UsePortalRequestSchema.parse({ expected, entrance: tile })
  const pAgentSettings = agentSettingsDefaults
  const actor = { via: 'Human', account: { id, email: credentials.email, handle: pRegisterRequest.handle } }
  const circleResult = { ...CircleSchema.parse(responseSample(CircleSchema)), id: circle, name }
  const groupResult = { ...GroupSchema.parse(responseSample(GroupSchema)), id: group, name }
  const gate = AgentGateSchema.parse(responseSample(AgentGateSchema))
  const from = AccountIdSchema.parse('a2345678-1234-4234-9234-000000000002')
  const invitation = { from, to: id }
  const cases: Check[] = [
    [new GetMeAPI(), 'GET', 'identity/me', 200, null, false, actor],
    [new RegisterAPI(pRegisterRequest), 'POST', 'identity/register', 200, pRegisterRequest, false, actor],
    [new LoginAPI(pLoginRequest), 'POST', 'identity/login', 200, pLoginRequest, false, actor],
    [new LogoutAPI(), 'POST', 'identity/logout', 204, null, false, undefined],
    [new IssuePairingCodeAPI(), 'POST', 'identity/pairing-code', 200, null, false, responseSample(PairingCodeIssuedSchema)],
    [new RevokeAgentAPI(), 'POST', 'identity/agent/revoke', 204, null, false, undefined],
    [new GetAgentLinkAPI(), 'GET', 'identity/agent', 200, null, false, responseSample(AgentLinkSchema)],
    [new GetWorldInfoAPI(), 'GET', 'world/info', 200, null, false, responseSample(WorldInfoSchema)],
    [new TeleportAPI(lease, pTeleportRequest), 'POST', 'world/teleport', 200, pTeleportRequest, true, responseSample(SelfStatusSchema)],
    [new MoveToAPI(lease, pMoveToRequest), 'POST', 'world/move-to', 200, pMoveToRequest, true, responseSample(MoveTicketSchema)],
    [new RepelAPI(lease, pRepelRequest), 'POST', 'world/repel', 200, pRepelRequest, true, responseSample(RepelResultSchema)],
    [new SetDelegationAPI(pDelegationRequest), 'POST', 'world/delegation', 200, pDelegationRequest, false, { presence: { ...gate.presence, delegation: 'Human' }, blockers: ['AgentOffline','HumanControl'] }],
    [new GetCardAPI({ accountId: id }), 'GET', 'profile/card/' + id, 200, null, false, responseSample(PlayerCardSchema)],
    [new PutCardAPI(pCardFaceChange), 'PUT', 'profile/card', 200, pCardFaceChange, false, { accountId: id, handle: 'alice', face: pCardFaceChange.after }],
    [new BrowseDirectoryAPI({ q: DirectorySearchTermSchema.parse("A B") }), 'GET', 'profile/directory?q=A+B', 200, null, false, responseSample(DirectoryPageSchema)],
    [new SendAPI(pSendRequest), 'POST', 'chat/send', 200, pSendRequest, false, { ...MessageSchema.parse(responseSample(MessageSchema)), body: pSendRequest.body }],
    [new GetHistoryAPI({ conversation, limit: 1 }), 'GET', 'chat/history?conversation=' + conversation + '&limit=1', 200, null, false, [responseSample(MessageSchema)]],
    [new MarkReadAPI(pReadRequest), 'POST', 'chat/read', 204, pReadRequest, false, undefined],
    [new GetInboxAPI(), 'GET', 'chat/inbox', 200, null, false, [responseSample(InboxEntrySchema)]],
    [new ClearHistoryAPI(pClearRequest), 'POST', 'chat/clear', 200, pClearRequest, false, responseSample(ClearResultSchema)],
    [new SaveAsGroupAPI(pSaveAsGroupRequest), 'POST', 'social/circle/save-as-group', 200, pSaveAsGroupRequest, false, groupResult],
    [new RespondGroupAPI(pGroupRespondRequest), 'POST', 'social/group/respond', 200, pGroupRespondRequest, false, groupResult],
    [new InviteGroupAPI(pGroupInviteRequest), 'POST', 'social/group/invite', 200, pGroupInviteRequest, false, { ...invitation, subject: { kind: 'ToGroup', group } }],
    [new LeaveGroupAPI(pLeaveGroupRequest), 'POST', 'social/group/leave', 204, pLeaveGroupRequest, false, undefined],
    [new GetRequestsAPI(), 'GET', 'social/requests', 200, null, false, responseSample(RequestsSchema)],
    [new DismissMissedAPI(pDismissMissedRequest), 'POST', 'social/requests/dismiss-missed', 204, pDismissMissedRequest, false, undefined],
    [new GetRelationsAPI(), 'GET', 'social/relations', 200, null, false, responseSample(RelationsSchema)],
    [new AcquaintAPI(pAcquaintRequest), 'POST', 'social/friend/acquaint', 200, pAcquaintRequest, false, { ...invitation, subject }],
    [new PromoteAPI(pPromoteRequest), 'POST', 'social/friend/promote', 200, pPromoteRequest, false, { ...invitation, subject: { kind: 'Promote' } }],
    [new RespondFriendAPI(pRespondRequest), 'POST', 'social/friend/respond', 200, pRespondRequest, false, responseSample(RelationsSchema)],
    [new RemoveFriendAPI(pOtherRequest), 'POST', 'social/friend/remove', 204, pOtherRequest, false, undefined],
    [new BlockAPI(pOtherRequest), 'POST', 'social/block', 204, pOtherRequest, false, undefined],
    [new UnblockAPI(pOtherRequest), 'POST', 'social/unblock', 204, pOtherRequest, false, undefined],
    [new CreateCircleAPI(pCircleCreateRequest), 'POST', 'social/circle/create', 200, pCircleCreateRequest, false, circleResult],
    [new JoinCircleAPI(pCircleMembershipRequest), 'POST', 'social/circle/join', 200, pCircleMembershipRequest, false, circleResult],
    [new LeaveCircleAPI(pCircleMembershipRequest), 'POST', 'social/circle/leave', 204, pCircleMembershipRequest, false, undefined],
    [new RenameCircleAPI(pCircleRenameRequest), 'POST', 'social/circle/rename', 200, pCircleRenameRequest, false, circleResult],
    [new GetNearbyCirclesAPI(), 'GET', 'social/circle/nearby', 200, null, false, [responseSample(CircleSchema)]],
    [new GetGateAPI(), 'GET', 'agent/gate', 200, null, false, responseSample(AgentGateSchema)],
    [new GetAsksAPI(), 'GET', 'agent/asks', 200, null, false, [responseSample(OwnerAskSchema)]],
    [new AnswerAskAPI(pAskAnswerRequest), 'POST', 'agent/asks/answer', 204, pAskAnswerRequest, false, undefined],
    [new GetSettingsAPI(), 'GET', 'agent/settings', 200, null, false, responseSample(StoredAgentSettingsSchema)],
    [new PutSettingsAPI(pAgentSettings), 'PUT', 'agent/settings', 200, pAgentSettings, false, responseSample(StoredAgentSettingsSchema)],
    [new ProposeCardAPI(pCardProposalRequest), 'POST', 'agent/proposal', 200, pCardProposalRequest, false, { ...CardProposalSchema.parse(responseSample(CardProposalSchema)), ...pCardProposalRequest }],
    [new GetProposalsAPI(), 'GET', 'agent/proposals', 200, null, false, [responseSample(CardProposalSchema)]],
    [new DecideProposalAPI(pCardProposalDecision), 'POST', 'agent/proposals/decide', 204, pCardProposalDecision, false, undefined],
    [new GetGlobalChatAPI({ after: GlobalLineIdSchema.parse(id) }), 'GET', 'community/chat?after=' + id, 200, null, false, responseSample(GlobalChatPageSchema)],
    [new SayGlobalAPI(pGlobalTextByJSON), 'POST', 'community/chat', 200, pGlobalTextByJSON, false, { ...GlobalLineSchema.parse(responseSample(GlobalLineSchema)), text: pGlobalTextByJSON.text }],
    [new ReportAPI(pReportRequest), 'POST', 'community/report', 204, pReportRequest, false, undefined],
    [new GetCrowdsAPI(), 'GET', 'community/crowds', 200, null, false, responseSample(CrowdMapSchema)],
    [new GetLanInfoAPI(), 'GET', 'lan/info', 200, null, false, responseSample(LanInfoSchema)],
    [new GetAtlasAPI(), 'GET', 'world/atlas', 200, null, false, responseSample(AtlasSnapshotSchema)],
    [new EnterWorldAPI(lease, pEnterWorldRequest), 'POST', 'world/enter', 200, pEnterWorldRequest, true, { ...gate, presence: { ...gate.presence, scene: 'plaza' } }],
    [new LeaveWorldAPI(lease, pLeaveWorldRequest), 'POST', 'world/leave', 200, pLeaveWorldRequest, true, responseSample(AgentGateSchema)],
    [new ListSkinsAPI(), 'GET', 'profile/skins', 200, null, false, [responseSample(SkinSchema)]],
    [new ChangeSkinAPI(pChangeSkinRequest), 'PUT', 'profile/card/skin', 200, pChangeSkinRequest, false, { accountId: id, handle: 'alice', face: { ...card, skinId: pChangeSkinRequest.skinId } }],
    [new UsePortalAPI(lease, pUsePortalRequest), 'POST', 'world/portal', 200, pUsePortalRequest, true, responseSample(SelfStatusSchema)],
  ]
  assert.equal(cases.length, 57)
  const original = globalThis.fetch
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const pending: Request[] = []
  if (!oldLocation) Object.defineProperty(globalThis, 'location', {
    value: new URL('https://example.test'), configurable: true
  })
  try {
    globalThis.fetch = async () => Response.json(responseSample(PlayerCardSchema))
    const wrongId = AccountIdSchema.parse('11111111-1111-4111-a111-111111111111')
    const wrongCard = await new GetCardAPI({accountId:wrongId}).send()
    assert.equal(wrongCard.kind, 'failed')
    assert.equal(wrongCard.failure.kind, 'transport')
    assert.equal(wrongCard.failure.reason, 'response')
    globalThis.fetch = async () => Response.json([responseSample(MessageSchema)])
    const wrongHistory = await new GetHistoryAPI({conversation:ConversationIdSchema.parse(wrongId)}).send()
    assert.equal(wrongHistory.kind, 'failed')
    assert.equal(wrongHistory.failure.kind, 'transport')
    assert.equal(wrongHistory.failure.reason, 'response')
    let transmitted = 0
    let accepted200 = 0
    globalThis.fetch = async () => { transmitted++; return new Response(null, {status: 204}) }
    const unexpectedField = {...pCircleMembershipRequest, extra: 42}
    const refused = await new JoinCircleAPI(unexpectedField).send()
    assert.equal(refused.kind, 'failed')
    assert.equal(refused.failure.kind, 'transport')
    assert.equal(refused.failure.reason, 'request')
    assert.equal(transmitted, 0)
    for (const [api, method, path, success, body, needsLease, expectedResult] of cases) {
      const target = location.origin + '/api/v1/' + path
      globalThis.fetch = async req => {
        assert(req instanceof Request)
        pending.push(req)
        return new Response(null, { status: 204 })
      }
      const outcome = await api.send()
      assert.equal(pending.length, 1, path)
      const actual = pending.pop()
      assert(actual)
      assert.equal(actual.url, target)
      assert.equal(actual.method, method)
      assert.equal(actual.headers.get('X-AHC-CSRF'), method === 'GET' ? null : '1')
      assert.equal(actual.headers.get('X-AHC-Pilot'), needsLease ? lease : null)
      assert.equal(actual.headers.get('Content-Type'), body === null ? null : 'application/json')
      if (body === null) assert.equal(actual.body, null)
      else assert.deepEqual(await actual.json(), body)
      if (success === 204) assert.deepEqual(outcome, { kind: 'succeeded', result: undefined })
      else {
        assert.equal(outcome.kind, 'failed')
        assert.equal(outcome.failure.kind, 'transport')
        assert.equal(outcome.failure.reason, 'response')
      }
      if (success === 200) {
        globalThis.fetch = async () => Response.json(expectedResult)
        const parsed = await api.send()
        assert.deepEqual(parsed, {kind:'succeeded', result: expectedResult}, path)
        accepted200++
      }
      globalThis.fetch = async () => Response.json({unexpectedResponse:true})
      const malformed = await api.send()
      assert.equal(malformed.kind, 'failed', path)
      assert.equal(malformed.failure.kind, 'transport', path)
      assert.equal(malformed.failure.reason, 'response', path)
      const error = { kind: 'Unauthenticated' }
      globalThis.fetch = async () => Response.json(error, { status: 401 })
      assert.deepEqual(await api.send(), { kind: 'failed', failure: { kind: 'command', error } })
    }
    assert.equal(accepted200, 45)
    console.log('verified 45 x 200, 12 x 204, 57 malformed bodies, 57 x 401')
  } finally {
    globalThis.fetch = original
    if (!oldLocation) Reflect.deleteProperty(globalThis, 'location')
  }
}

it('57 个浏览器操作逐项发送和解码', runContractTests)
