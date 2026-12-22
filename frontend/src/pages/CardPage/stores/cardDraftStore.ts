import type { AccountId } from "../../../apis/identity/objects/AccountId"
import type { CardFace } from "../../../apis/profile/objects/CardFace"
import { isAccount } from "../../../app/session/sessionStore"
import type { CardDraft } from "../objects/CardDraft"

type Kept = { accountId: AccountId; version: number; edit: CardDraft; before: CardFace }

// 写到一半去别处看一眼，回来还能接着写。只放在内存里，换账号或重新登录后作废。
let kept: Kept | null = null

export function keepDraft(next: Kept | null): void {
  kept = next
}

export function recallDraft(accountId: AccountId, version: number): Pick<Kept, "edit" | "before"> | null {
  if (!kept || kept.accountId !== accountId || kept.version !== version || !isAccount(accountId, version)) return null
  return { edit: kept.edit, before: kept.before }
}
