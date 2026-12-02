import { expect, it } from "vitest";
import type { AvatarView, CommandError, InboxEntry, Invitation, Relations } from "@/infrastructure/contract";
import { cooldownLeft, friendRows, nearbyPlayers, pendingPrompts, pollDelayMs, remainingLabel, socialErrorText } from "./social";

const now = Date.parse("2026-11-30T09:00:00Z");
const after = (seconds: number) => new Date(now + seconds * 1000).toISOString();
const noRelations: Relations = { friends: [], circles: [], groups: [], blocked: [], incoming: [], outgoing: [] };

it("U1 半径包含边界，排除屏蔽账号，按距离与账号排序", () => {
  const self = { x: 0, y: 2 };
  const human = { kind: "Human" } as const;
  const agent = { kind: "Agent", hp: 80 } as const;
  const others: AvatarView[] = [
    { accountId: "c", facing: "S", tile: { x: 0, y: -2 }, controller: human },
    { accountId: "far", facing: "S", tile: { x: 5, y: 2 }, controller: human },
    { accountId: "b", facing: "S", tile: { x: -4, y: 2 }, controller: agent },
    { accountId: "close", facing: "S", tile: { x: 3, y: 2 }, controller: human },
    { accountId: "hidden", facing: "S", tile: self, controller: agent },
  ];
  expect(nearbyPlayers(self, others.values(), 4, new Set(["hidden"]))).toEqual([
    { accountId: "close", distance: 3, controller: human },
    { accountId: "b", distance: 4, controller: agent },
    { accountId: "c", distance: 4, controller: human },
  ]);
});

it.each([
  [24 * 3600, "24h"], [23 * 3600 + 59 * 60, "23h"], [3600, "1h"],
  [59 * 60 + 30, "60m"], [10, "1m"], [0, "已过期"], [-1, "已过期"],
] as const)("U2 剩余 %i 秒显示 %s", (seconds, label) => {
  expect(remainingLabel(after(seconds), now)).toBe(label);
});

function invite(from: string, to: string, subject: Invitation["subject"], seconds: number): Invitation {
  return { from, to, subject, expiresAt: after(seconds) };
}

it("U3 按期限与账号排列好友，按会话取未读数，只匹配有效的发出升级邀请", () => {
  const incomingPromote = invite("late", "me", { kind: "Promote" }, 90);
  const relations: Relations = {
    ...noRelations,
    friends: [
      { other: "p2", conversation: "cp2", tier: { kind: "Permanent" } },
      { other: "late", conversation: "cl", tier: { kind: "Temporary", expiresAt: after(200) } },
      { other: "p1", conversation: "cp1", tier: { kind: "Permanent" } },
      { other: "soon", conversation: "cs", tier: { kind: "Temporary", expiresAt: after(20) } },
    ],
    incoming: [incomingPromote],
    outgoing: [
      invite("me", "soon", { kind: "Promote" }, 1),
      invite("me", "late", { kind: "Promote" }, 0),
      invite("me", "p1", { kind: "Acquaint" }, 90),
    ],
  };
  const inbox: InboxEntry[] = [
    { conversation: "cs", channel: { kind: "Direct" }, unread: 3 },
    { conversation: "cp2", channel: { kind: "Direct" }, unread: 2 },
  ];
  expect(friendRows(relations, inbox, now)).toEqual([
    { accountId: "soon", conversation: "cs", tier: "temporary", expiresAt: after(20), unread: 3, promotePending: true },
    { accountId: "late", conversation: "cl", tier: "temporary", expiresAt: after(200), unread: 0, promotePending: false },
    { accountId: "p1", conversation: "cp1", tier: "permanent", expiresAt: null, unread: 0, promotePending: false },
    { accountId: "p2", conversation: "cp2", tier: "permanent", expiresAt: null, unread: 2, promotePending: false },
  ]);
});

it("U4 仅显示未过期的搭话与升级来信，先显示最早到期项", () => {
  const first = invite("one", "me", { kind: "Acquaint" }, 10);
  const second = invite("two", "me", { kind: "Promote" }, 30);
  const incoming = [
    second, invite("one", "me", { kind: "Promote" }, 0),
    invite("three", "me", { kind: "ToCircle", circle: "circle" }, 20),
    first, invite("four", "me", { kind: "ToGroup", group: "group" }, 15),
  ];
  expect(pendingPrompts({ ...noRelations, incoming, outgoing: [invite("me", "five", { kind: "Promote" }, 2)] }, now))
    .toEqual([first, second]);
});

const fallback = "网络或服务器异常，请稍后再试";
const errorCases: [CommandError, string][] = [
  [{ kind: "OutOfRange", maxDistance: 4 }, "距离太远（需在 4 格内）"],
  [{ kind: "Conflict", reason: "notInWorld" }, "对方或你不在世界中"],
  [{ kind: "Conflict", reason: "alreadyFriends" }, "你们已经是好友"],
  [{ kind: "Conflict", reason: "invitationPending" }, "已发出邀请，等待对方回应"],
  [{ kind: "Conflict", reason: "notTemporaryFriend" }, "只有临时好友可以升级"],
  [{ kind: "Conflict", reason: "friendLimit" }, "好友已达上限（200 人）"],
  [{ kind: "Conflict", reason: "idempotencyKey" }, "请求冲突，请重试"],
  [{ kind: "Forbidden", reason: "blocked" }, "无法向对方发送邀请"],
  [{ kind: "Forbidden", reason: "conversation" }, "好友关系已失效，再次搭话后可继续聊天"],
  [{ kind: "NotFound", what: "invitation" }, "邀请已过期"],
  [{ kind: "RateLimited", retryAfterMs: 10 }, "操作太频繁，请稍后再试"],
  [{ kind: "Invalid", field: "body", reason: "内容太长" }, "内容太长"],
  [{ kind: "Conflict", reason: "unknown" }, fallback],
  [{ kind: "Forbidden", reason: "unknown" }, fallback],
  [{ kind: "NotFound", what: "account" }, fallback],
  [{ kind: "Unauthenticated" }, fallback],
];
it.each(errorCases)("U5 命令错误 %j 显示 %s", (error, expected) => {
  expect(socialErrorText({ kind: "command", error })).toBe(expected);
});
it("U5 传输失败使用通用文案", () => {
  expect(socialErrorText({ kind: "transport", message: "disconnected" })).toBe(fallback);
});

it.each([[0, 5000], [1, 10_000], [2, 20_000], [3, 30_000], [9, 30_000]])(
  "U6 连续 %i 次传输失败后等待 %i 毫秒", (failures, expected) => {
    expect(pollDelayMs(failures)).toBe(expected);
  },
);
it("U6 历史轮询成功后等待三秒，传输失败后执行同一退避规则", () => {
  expect(pollDelayMs(0, 3000)).toBe(3000);
  expect(pollDelayMs(1, 3000)).toBe(10_000);
});

const circleErrorCases: [CommandError, string][] = [
  [{ kind: "NotEnoughMp", required: 15, current: 7.9 }, "MP 不足（需要 15，当前 7）"],
  [{ kind: "OutOfRange", maxDistance: 4 }, "距离太远（需在 4 格内）"],
  [{ kind: "Conflict", reason: "circleDissolved" }, "圈已消散"],
  [{ kind: "Conflict", reason: "alreadyMember" }, "你已在这个圈里"],
  [{ kind: "Conflict", reason: "notMember" }, "你不在这个圈里"],
  [{ kind: "Conflict", reason: "notSettled" }, "只有黄圈可以设置开放"],
  [{ kind: "Forbidden", reason: "circleClosed" }, "这个圈不开放加入"],
  [{ kind: "Forbidden", reason: "notCreator" }, "只有画圈的人可以这样做"],
  [{ kind: "NotFound", what: "circle" }, "圈不存在"],
];
it.each(circleErrorCases)("U18 圈命令错误 %j 显示 %s", (error, expected) => {
  expect(socialErrorText({ kind: "command", error })).toBe(expected);
});

it("059 击倒冷却：剩余时间文案与 Cooldown 错误提示", () => {
  const now = Date.parse("2026-12-02T06:00:00Z");
  expect(cooldownLeft("2026-12-02T06:04:05Z", now)).toBe("4 分 05 秒");
  expect(cooldownLeft("2026-12-02T06:00:30Z", now)).toBe("30 秒");
  expect(cooldownLeft("2026-12-02T05:59:00Z", now)).toBe("0 秒");
  const until = new Date(Date.now() + 90_000).toISOString();
  expect(socialErrorText({ kind: "command", error: { kind: "Cooldown", until } as CommandError })).toMatch(/^刚被驱赶出局，社交冷却中（1 分 (29|30) 秒后恢复）$/);
});
