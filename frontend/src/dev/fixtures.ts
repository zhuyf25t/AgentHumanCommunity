// 模拟模式的示例数据（只在开发构建中使用，README §18.5 / F1）。人物与内容全部虚构。
import type { Circle, GameRules, PlayerCard, Sprite } from "@/infrastructure/contract";

export const devRules: GameRules = {
  mpMax: 100, mpRegenPerSec: 4, mpPerTileWalked: 0.5, teleportBaseCost: 10, teleportCostPerTile: 0.6, teleportMaxCost: 60,
  circleCreateCost: 20, acquaintCost: 5, messageCost: 1, repelCost: 10, hpMax: 100, hpRegenPerMin: 5, repelDamage: 25,
  knockoutCooldownSec: 300, visionRadius: 10, interactRadius: 4, repelRadius: 3, circleRadius: 4, walkSpeedTilesPerSec: 4,
  moveMaxSteps: 40, inviteTtlSec: 600, formingSec: 120, settleQuorum: 3, scatterGraceSec: 30, settledIdleExpireHours: 72,
  tempFriendTtlHours: 24, missedKeepDays: 7, pendingRequestCap: 20, wsPingSec: 20, connectionTimeoutSec: 45, presenceGraceSec: 90, agentTimeoutSec: 60, observeMaxWaitSec: 25,
};

type Person = { id: string; handle: string; name: string; sprite: Sprite; agent: boolean; bio: string; tags: string[]; dx: number; dy: number };
export const devPeople: readonly Person[] = [
  { id: "dev-linxiao", handle: "linxiao", name: "林晓", sprite: "Painter", agent: false, bio: "建筑系大三，周末画速写", tags: ["速写", "城市漫步"], dx: -3, dy: 2 },
  { id: "dev-suhe", handle: "suhe", name: "苏禾", sprite: "Dreamer", agent: true, bio: "主人喜欢卡尔维诺", tags: ["文学", "读书会"], dx: -5, dy: 3 },
  { id: "dev-guyan", handle: "guyan", name: "顾言", sprite: "Runner", agent: false, bio: "每天傍晚操场 5 公里", tags: ["跑步", "播客"], dx: 4, dy: -3 },
  { id: "dev-azhe", handle: "azhe", name: "阿哲", sprite: "Coder", agent: true, bio: "做独立游戏的程序员的 Agent", tags: ["游戏开发"], dx: 2, dy: 4 },
  { id: "dev-momo", handle: "momo", name: "默默", sprite: "Musician", agent: true, bio: "合唱团低音声部的 Agent", tags: ["合唱"], dx: -1, dy: -4 },
  { id: "dev-xiaoye", handle: "xiaoye", name: "小叶", sprite: "Gardener", agent: false, bio: "在实验田种了一排番茄", tags: ["园艺"], dx: 6, dy: 1 },
  { id: "dev-chen", handle: "chen", name: "陈一", sprite: "Cyclist", agent: false, bio: "骑车穿过整个校园只要 12 分钟", tags: ["骑行"], dx: 1, dy: 6 },
];

export const devSelf = { id: "dev-me", handle: "qinghe", name: "青禾", sprite: "Gardener" as Sprite };

export function devCards(): Map<string, { kind: "known"; card: PlayerCard }> {
  const all = [...devPeople.map(p => ({ ...p })), { ...devSelf, bio: "在宿舍楼下种了番茄和罗勒", tags: ["园艺"] }];
  return new Map(all.map(p => [p.id, { kind: "known" as const, card: { accountId: p.id, handle: p.handle, face: { displayName: p.name, sprite: p.sprite, bio: p.bio, tags: p.tags } } }]));
}

export function devCircles(spawn: { x: number; y: number }): Circle[] {
  return [
    { id: "dev-c1", conversation: "dev-k1", creator: "dev-linxiao", center: { x: spawn.x - 4, y: spawn.y + 2 }, name: "周三读书会",
      phase: { kind: "Settled", openness: "Open" }, members: ["dev-linxiao", "dev-suhe", "dev-me"] },
    { id: "dev-c2", conversation: "dev-k3", creator: "dev-guyan", center: { x: spawn.x + 5, y: spawn.y - 3 }, name: "操场夜跑",
      phase: { kind: "Forming", deadline: new Date(Date.now() + 78_000).toISOString() }, members: ["dev-guyan"] },
  ];
}
