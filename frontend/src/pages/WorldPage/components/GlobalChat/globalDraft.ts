import type { AccountId } from '../../../../apis/identity/objects/AccountId'

// 去社交主页看一眼再回来，全服里写了一半的话还在，与私聊一致。只放在内存里，重新登录或换账号就清掉。
let kept = { owner: '', text: '' }
const ownerOf = (me: AccountId, version: number) => version + '/' + me

export function recallGlobalDraft(me: AccountId, version: number): string {
  return kept.owner === ownerOf(me, version) ? kept.text : ''
}

export function keepGlobalDraft(me: AccountId, version: number, text: string): void {
  kept = { owner: ownerOf(me, version), text }
}
