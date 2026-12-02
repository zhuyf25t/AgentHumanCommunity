// 请求弹窗的合并规则（README §18.9）：5 秒内到达的多个请求合成一条「N 个新请求」，同一时刻最多一条提示。
export const BURST_WINDOW_MS = 5000;

export type PromptMode = { kind: "none" } | { kind: "single" } | { kind: "burst"; count: number };

/**
 * 记录每个请求第一次出现的时刻（就地更新 firstSeen，并删除已不在列表中的键），返回此刻该怎么提示。
 * keys：当前所有待处理请求的键；now：当前时刻（毫秒）。
 */
export function promptMode(firstSeen: Map<string, number>, keys: readonly string[], now: number): PromptMode {
  const live = new Set(keys);
  for (const key of [...firstSeen.keys()]) if (!live.has(key)) firstSeen.delete(key);
  for (const key of keys) if (!firstSeen.has(key)) firstSeen.set(key, now);
  if (keys.length === 0) return { kind: "none" };
  const fresh = keys.filter((key) => now - (firstSeen.get(key) ?? now) < BURST_WINDOW_MS).length;
  return fresh >= 2 ? { kind: "burst", count: fresh } : { kind: "single" };
}
