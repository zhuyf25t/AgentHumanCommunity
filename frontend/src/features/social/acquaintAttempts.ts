import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { ConnectionState } from '../../apis/realtime/ConnectionState'
import type { AcquaintRequest } from '../../apis/social/objects/apiTypes/friends/AcquaintRequest'
import type { WorldRevision } from '../../apis/world/objects/WorldRevision'
import type { Mp } from '../../apis/world/objects/avatars/Mp'
import { newIdempotencyKey } from '../../platform/http/newIdempotencyKey'

type Attempt = Readonly<{
  version: number
  input: AcquaintRequest
  sentAt: number
  cost: Mp
  connection: ConnectionState
  revision: WorldRevision
}>

// 入口切换可能卸载弹窗。未确认的动作保留首次发送时间和原键，仅存于本次登录内存中。
const attempts = new Map<AccountId, { pending: boolean; attempt: Attempt }>()

export function beginAcquaint(
  input: Omit<AcquaintRequest, 'key'>, context: Omit<Attempt, 'input'>
): Attempt | null {
  const stored = attempts.get(input.to)
  const previous = stored?.attempt.version === context.version ? stored : undefined
  if (previous?.pending) return null
  const attempt = previous && previous.attempt.input.opening === input.opening
    ? previous.attempt
    : { ...context, input: { ...input, key: newIdempotencyKey() } }
  attempts.set(input.to, { attempt, pending: true })
  return attempt
}

export function finishAcquaint(attempt: Attempt, uncertain: boolean): void {
  const { to } = attempt.input
  if (attempts.get(to)?.attempt !== attempt) return
  if (uncertain) attempts.set(to, { attempt, pending: false })
  else attempts.delete(to)
}

export function resetAcquaintAttempts(): void {
  attempts.clear()
}
