import type { AccountId } from '@/objects/identity/AccountId'
import type { ConnectionState } from '@/system/api/realtime/ConnectionState'
import type { AcquaintRequest } from '@/objects/social/apiTypes/AcquaintRequest'
import type { AvatarRevision } from '@/objects/world/AvatarRevision'
import type { Mp } from '@/objects/world/Mp'
import { newIdempotencyKey } from '@/system/api/newIdempotencyKey'

type Attempt = Readonly<{
  version: number
  input: AcquaintRequest
  sentAt: number
  cost: Mp
  connection: ConnectionState
  revision: AvatarRevision
}>

// 入口切换可能卸载弹窗。未确认的动作保留首次发送时间和原键，仅存于本次登录内存中。
const attempts = new Map<AccountId, { pending: boolean; attempt: Attempt }>()

export function beginAcquaint(
  to: AccountId, context: Omit<Attempt, 'input'>
): Attempt | null {
  const stored = attempts.get(to)
  const previous = stored?.attempt.version === context.version ? stored : undefined
  if (previous?.pending) return null
  const attempt = previous?.attempt ?? { ...context, input: { to, key: newIdempotencyKey() } }
  attempts.set(to, { attempt, pending: true })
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
