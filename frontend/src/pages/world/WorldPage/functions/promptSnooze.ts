// 顶部请求提示的「稍后处理」（2026-12-09 所有者反馈：过期或一时不想处理的请求一直挂在顶部关不掉；
// 「一次弹挺多申请可以，但不能一直挂着」）。
// 规则：同一时刻最多一张提示；点「稍后」就收进「请求」页（红点计数还在），之后不再弹出。
// 对着当前这条 60 秒没反应，说明此刻不想处理：它和它露面之前就积压着的请求一起收起；之后新来的照常弹。
// 收起的键存在 localStorage，刷新页面也不会重新弹出；请求处理掉或过期后键自然失效，保存时清理。

export const AUTO_SNOOZE_MS = 60_000;
const STORAGE_KEY = "ahc.snoozedPrompts";
const MAX_KEYS = 200;

export function loadSnoozed(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Set<string> {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

/** 只保留仍在待处理列表里的键（加上本次新收起的），避免无限增长。 */
export function saveSnoozed(keys: ReadonlySet<string>, live: readonly string[],
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): Set<string> {
  const alive = new Set(live);
  const kept = [...keys].filter((k) => alive.has(k)).slice(-MAX_KEYS);
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(kept)); } catch { /* 隐私模式等：只在内存里记 */ }
  return new Set(kept);
}

/** 提示区的计时：每个请求第一次出现的时刻，以及当前顶在最前面的那条从何时开始露面。 */
export type PromptClock = { arrived: Map<string, number>; head: { key: string; since: number } | null };
export const newPromptClock = (): PromptClock => ({ arrived: new Map(), head: null });

/** 这次该显示哪些请求：去掉收起的；最前面那条露面满 AUTO_SNOOZE_MS 时，它和更早到的一起放进 expired。 */
export function visiblePrompts<T>(prompts: readonly T[], keyOf: (item: T) => string, snoozed: ReadonlySet<string>,
  clock: PromptClock, now: number): { shown: T[]; expired: string[] } {
  const shown = prompts.filter((p) => !snoozed.has(keyOf(p)));
  const keys = shown.map(keyOf);
  const live = new Set(keys);
  for (const key of [...clock.arrived.keys()]) if (!live.has(key)) clock.arrived.delete(key);
  for (const key of keys) if (!clock.arrived.has(key)) clock.arrived.set(key, now);
  const head = keys[0];
  if (head === undefined) { clock.head = null; return { shown, expired: [] }; }
  if (clock.head?.key !== head) clock.head = { key: head, since: now };
  if (now - clock.head.since < AUTO_SNOOZE_MS) return { shown, expired: [] };
  const cutoff = clock.head.since;
  const expired = keys.filter((key) => (clock.arrived.get(key) ?? now) <= cutoff);
  return { shown: shown.filter((p) => !expired.includes(keyOf(p))), expired };
}
