// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const ConflictReasonSchema = z.enum(["email","handle","staleWorld","idempotencyKey","ambiguousReport","cardChanged","notInWorld","wait already pending","ask closed","proposalDailyLimit","reportDailyLimit","inZone","skinChanged","noFreeLanding","maintenanceRequired","zoneFull","pendingAcquaint","invitationPending","alreadyFriends","notTemporaryFriend","notEligible","friendLimit","circleDissolved","notSettled","circleClosed","alreadyMember","votePending","voteExpired","groupDissolved","groupVoting","groupFull"])
export type ConflictReason = z.output<typeof ConflictReasonSchema>
