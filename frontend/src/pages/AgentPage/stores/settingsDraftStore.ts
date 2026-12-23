import type { StoredAgentSettings } from "../../../apis/agent/objects/settings/StoredAgentSettings"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import { isAccount } from "../../../app/session/sessionStore"
import type { SettingsAnswers } from "../objects/SettingsAnswers"

type Kept = { accountId: AccountId; version: number; base: StoredAgentSettings["updatedAt"] | null; answers: SettingsAnswers }

// 填到一半去看名片，回来还能接着填。只放在内存里，换账号、重新登录或设置在别处更新后作废。
let kept: Kept | null = null

export function keepAnswers(next: Kept | null): void {
  kept = next
}

export function hasAnswers(accountId: AccountId, version: number): boolean {
  return kept !== null && kept.accountId === accountId && kept.version === version && isAccount(accountId, version)
}

export function recallAnswers(accountId: AccountId, version: number, base: Kept["base"]): SettingsAnswers | null {
  return kept && hasAnswers(accountId, version) && kept.base === base ? kept.answers : null
}
