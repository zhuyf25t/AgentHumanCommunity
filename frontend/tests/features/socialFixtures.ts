import { AccountSchema } from '../../src/apis/identity/objects/Account'
import { AccountIdSchema } from '../../src/apis/identity/objects/AccountId'
import { TimestampSchema } from '../../src/apis/system/objects/Timestamp'
import { setSession } from '../../src/app/session/sessionStore'

export function uuid(index: number): string {
  return '00000000-0000-4000-8000-' + index.toString().padStart(12, '0')
}

export const me = AccountIdSchema.parse(uuid(1))
export const peer = AccountIdSchema.parse(uuid(2))
export const another = AccountIdSchema.parse(uuid(3))
export const now = Date.parse('2026-01-10T01:02:03.000Z')
export const at = (delta: number) => TimestampSchema.parse(new Date(now + delta).toISOString())

export function login(id = me): void {
  const account = AccountSchema.parse({ id, email: 'player@example.org', handle: 'player' })
  setSession({ kind: 'signedIn', actor: { account, via: 'Human' } })
}

export function delayed<T>() {
  let resolve: ((result: T) => void) | undefined
  const promise = new Promise<T>(accept => { resolve = accept })
  return {
    promise,
    finish(value: T) {
      if (!resolve) throw new Error('无待完成的请求')
      resolve(value)
      resolve = undefined
    }
  }
}
