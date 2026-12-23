import type { AccountId } from '@/apis/identity/objects/AccountId'
import type { SceneId } from '@/apis/world/objects/campus/SceneId'

type Read = Readonly<Record<string, readonly string[]>>

// 只记在这台设备上，按账号分开。记的是文字本身的短码：地图换了文字，那一处就重新算没看过。
const keyOf = (account: AccountId) => 'ahc-read-notes:' + account

function codeOf(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(36)
}

function load(account: AccountId): Read {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(keyOf(account)) ?? '{}')
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string[]] =>
      Array.isArray(entry[1]) && entry[1].every(code => typeof code === 'string')))
  } catch { return {} }
}

function readIn(account: AccountId, scene: string): readonly string[] {
  const read = load(account)
  return Object.hasOwn(read, scene) ? read[scene] ?? [] : []
}

export function hasRead(account: AccountId, scene: SceneId, text: string): boolean {
  return readIn(account, scene).includes(codeOf(text))
}

/** 这一处算看过了。存不下就算了，不打扰人。 */
export function markRead(account: AccountId, scene: SceneId, text: string): void {
  const codes = readIn(account, scene), code = codeOf(text)
  if (codes.includes(code)) return
  try { localStorage.setItem(keyOf(account), JSON.stringify({ ...load(account), [scene]: [...codes, code] })) } catch { /* 下次再记。 */ }
}

/** 这些文字里看过的那几处，次序不变。 */
export function readAmong(account: AccountId, scene: string, texts: Iterable<string>, current?: string): readonly string[] {
  const codes = new Set(readIn(account, scene))
  if (current !== undefined) codes.add(codeOf(current))
  return [...texts].filter(text => codes.has(codeOf(text)))
}

/** 场景里的这些文字，连同正在看的一处，一共看过几处。 */
export function countRead(account: AccountId, scene: string, texts: Iterable<string>, current: string): number {
  return readAmong(account, scene, texts, current).length
}
