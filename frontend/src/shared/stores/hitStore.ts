// 驱赶的瞬时效果（工单 059）：Relay 收到 World.Repelled 时广播，画布订阅后让被驱赶的角色抖一下、飘出伤害数字。
// 只是一次性的视觉事件，不存状态；HP 本身随 Roster / Status 更新。
export type HitEvent = { target: string; by: string; at: number };

const listeners = new Set<(hit: HitEvent) => void>();

export function emitHit(target: string, by: string): void {
  const hit = { target, by, at: performance.now() };
  for (const listener of listeners) listener(hit);
}

export function onHit(listener: (hit: HitEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
