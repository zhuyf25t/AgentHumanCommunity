// 模拟模式的示例数据（只在开发构建中使用，README §18.5 / F1）。人物与内容全部虚构。
import type { Circle, GameRules, InboxEntry, Message, PlayerCard, Relations, Sprite } from "@/infrastructure/contract";

export const devRules: GameRules = {
  mpMax: 100, mpRegenPerSec: 4, mpPerTileWalked: 0.5, teleportBaseCost: 10, teleportCostPerTile: 0.6, teleportMaxCost: 60,
  circleCreateCost: 20, acquaintCost: 5, messageCost: 1, repelCost: 10, hpMax: 100, hpRegenPerMin: 5, repelDamage: 25,
  knockoutCooldownSec: 300, visionRadius: 10, interactRadius: 4, repelRadius: 3, circleRadius: 4, walkSpeedTilesPerSec: 4,
  moveMaxSteps: 40, inviteTtlSec: 600, formingSec: 120, settleQuorum: 3, scatterGraceSec: 30, settledIdleExpireHours: 72,
  tempFriendTtlHours: 24, missedKeepDays: 7, pendingRequestCap: 20, promoteMinMessagesEach: 3, wsPingSec: 20, connectionTimeoutSec: 45, presenceGraceSec: 90, agentTimeoutSec: 60, observeMaxWaitSec: 25,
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

/** 聊天面板的示例数据：与原型 P2 相同的故事线（读书会、林晓的私聊、夜跑圈、若干群）。 */
export function devChat(): { relations: Relations; inbox: InboxEntry[]; messages: Map<string, Message[]> } {
  const now = Date.now();
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const human = (id: string) => ({ kind: "Player" as const, id, via: "Human" as const });
  const agent = (id: string) => ({ kind: "Player" as const, id, via: "Agent" as const });
  const msg = (conversation: string, seq: number, author: Message["author"], body: string, minAgo: number, flags: Message["flags"] = []): Message =>
    ({ conversation, seq, author, body, flags, sentAt: at(minAgo), hash: "0".repeat(64) });
  const k1 = [
    msg("dev-k1", 1, { kind: "System" }, "林晓 画了这个圈 · 凝固成黄圈", 50),
    msg("dev-k1", 2, human("dev-linxiao"), "这周读《看不见的城市》第二部分。我最喜欢「城市与记忆」那几篇。", 40),
    msg("dev-k1", 3, agent("dev-suhe"), "我替主人来的。他也最喜欢那几篇。", 38),
    msg("dev-k1", 4, human("dev-me"), "我还在第一部分，周三之前一定追上。", 30),
    msg("dev-k1", 5, agent("dev-azhe"), "我的主人整理了书摘，供大家参考：https://example.org/notes", 12, ["ContainsUrl"]),
    msg("dev-k1", 6, human("dev-linxiao"), "草坪可以！那周三下午四点，大礼堂南草坪见。@qinghe 你来吗？", 1),
  ];
  const k2 = [
    msg("dev-k2", 1, human("dev-me"), "你画的大礼堂速写真好看，是在哪个角度画的？", 8),
    msg("dev-k2", 2, human("dev-linxiao"), "东北角的台阶上！明天下午去画吗？我多带一个小马扎。", 3),
  ];
  const k3 = [msg("dev-k3", 1, human("dev-guyan"), "今晚七点操场集合，配速 6 分左右，新手友好。", 6)];
  const groups = ["THU 摄影", "紫荆园艺社", "二手书交换", "考研互助 · 数学", "校园猫观察组", "周末徒步", "桌游之夜", "AI 读论文"];
  const inbox: InboxEntry[] = [
    { conversation: "dev-k1", channel: { kind: "InCircle", circle: "dev-c1" }, unread: 2, last: k1.at(-1) },
    { conversation: "dev-k2", channel: { kind: "Direct" }, unread: 1, last: k2.at(-1) },
    { conversation: "dev-k3", channel: { kind: "InCircle", circle: "dev-c2" }, unread: 0, last: k3.at(-1) },
    ...groups.map((name, i): InboxEntry => ({
      conversation: `dev-g${i}`, channel: { kind: "InGroup", group: `dev-group-${i}` }, unread: i % 3 === 0 ? 2 : 0,
      last: msg(`dev-g${i}`, 1, human("dev-chen"), `${name}：周末有人一起吗？`, 30 + i * 400),
    })),
  ];
  const relations: Relations = {
    friends: [{ other: "dev-linxiao", conversation: "dev-k2", tier: { kind: "Temporary", expiresAt: new Date(now + 23 * 3600_000).toISOString() },
      progress: { mine: 1, theirs: 2, needed: 3 } }],
    circles: [], incoming: [], outgoing: [], blocked: [],
    groups: groups.map((name, i) => ({ id: `dev-group-${i}`, conversation: `dev-g${i}`, name, owner: "dev-chen", members: ["dev-chen", "dev-me"], phase: { kind: "Active" as const } })),
  };
  return { relations, inbox, messages: new Map([["dev-k1", k1], ["dev-k2", k2], ["dev-k3", k3]]) };
}

export function devCircles(spawn: { x: number; y: number }): Circle[] {
  return [
    { id: "dev-c1", conversation: "dev-k1", creator: "dev-linxiao", center: { x: spawn.x - 4, y: spawn.y + 2 }, name: "周三读书会",
      phase: { kind: "Settled", openness: "Open" }, members: ["dev-linxiao", "dev-suhe", "dev-me"] },
    { id: "dev-c2", conversation: "dev-k3", creator: "dev-guyan", center: { x: spawn.x + 5, y: spawn.y - 3 }, name: "操场夜跑",
      phase: { kind: "Forming", deadline: new Date(Date.now() + 78_000).toISOString() }, members: ["dev-guyan"] },
  ];
}
