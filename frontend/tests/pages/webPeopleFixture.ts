import { act, cleanup } from "@testing-library/react"
import { afterEach, beforeEach, vi } from "vitest"
import { AccountSchema } from "../../src/apis/identity/objects/Account"
import { PlayerCardSchema } from "../../src/apis/profile/objects/PlayerCard"
import { setSession } from "../../src/app/session/sessionStore"
import type { Outcome } from "../../src/platform/http/Outcome"

export const me = AccountSchema.parse({
  id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa", handle: "maple", email: "maple@example.test"
})
export const other = AccountSchema.parse({
  id: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb", handle: "willow", email: "willow@example.test"
})
export const card = PlayerCardSchema.parse({
  accountId: me.id, handle: me.handle,
  face: { displayName: "阿枫", skinId: "default", bio: "爱好音乐", tags: ["桌游 社"] }
})
export const now = Date.parse("2026-01-01T01:00:00.000Z")

export function login(account = me) {
  setSession({ kind: "signedIn", actor: { account, via: "Human" } })
}

export function pageFixture() {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    login()
  })
  afterEach(() => {
    cleanup()
    setSession({ kind: "anonymous" })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
}

export function deferred<T>() {
  let finish: (result: T) => void = () => { throw new Error("Promise 未初始化") }
  const promise = new Promise<T>(resolve => { finish = resolve })
  return { promise, finish }
}

export function ok<T>(result: T): Outcome<T> {
  return { kind: "succeeded", result }
}

export const offline: Outcome<never> = {
  kind: "failed", failure: { kind: "transport", reason: "network", message: "网络中断" }
}

export async function tick(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}
