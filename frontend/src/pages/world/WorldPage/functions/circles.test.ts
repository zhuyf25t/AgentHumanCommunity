import { expect, it } from "vitest";
import type { Circle, CirclePhase, InboxEntry, Invitation, Relations } from "@/infrastructure/contract";
import { palette } from "@/shared/theme";
import {
  bannerState, chatWritability, circleCenter, circleNameError, circlePrompts, circleRows, circleStyle,
  estimateMp, insideCircle, phaseLabel,
} from "./circles";

const now = Date.parse("2026-12-01T12:00:00Z");
const after = (ms: number) => new Date(now + ms).toISOString();
const open: CirclePhase = { kind: "Settled", openness: "Open" };
const closed: CirclePhase = { kind: "Settled", openness: "Closed" };
const forming: CirclePhase = { kind: "Forming", deadline: after(400) };
const proposed: CirclePhase = { kind: "Proposed", expiresAt: after(59_200) };
const dissolved: CirclePhase = { kind: "Dissolved" };
const noRelations: Relations = { friends: [], circles: [], groups: [], incoming: [], outgoing: [], blocked: [] };
const center = { x: 10.5, y: 10.5 };

function circle(id: string, props: Partial<Circle> = {}): Circle {
  return {
    id, conversation: "chat-" + id, creator: "owner", name: id, center: { x: 10, y: 10 },
    phase: open, members: ["owner"], ...props,
  };
}

function inboxFor(circle: Circle, unread = 0): InboxEntry {
  return { conversation: circle.conversation, channel: { kind: "InCircle", circle: circle.id }, unread };
}

it("U11 各阶段使用主题色，区分虚线、填充及消散", () => {
  expect(circleStyle(proposed)).toEqual({ color: palette.circleProposed, dashed: true, fillAlpha: 0 });
  expect(circleStyle(forming)).toEqual({ color: palette.circleForming, dashed: false, fillAlpha: 0 });
  expect(circleStyle(open)).toEqual({ color: palette.circleSettled, dashed: false, fillAlpha: 0.18 });
  expect(circleStyle(closed)).toEqual({ color: palette.circleSettled, dashed: false, fillAlpha: 0.08 });
  expect(circleStyle(dissolved)).toBeNull();
});

it("U12 格中心加半格，欧氏半径包含边界", () => {
  const c = circle("one");
  expect(circleCenter(c)).toEqual(center);
  expect(insideCircle({ x: 14.5, y: 10.5 }, c, 4)).toBe(true);
  expect(insideCircle({ x: 14.6, y: 10.5 }, c, 4)).toBe(false);
  expect(insideCircle({ x: 13.5, y: 12.5 }, c, 4)).toBe(true);
  expect(insideCircle({ x: 13.5, y: 13.5 }, c, 4)).toBe(false);
});

it.each<[CirclePhase, string]>([
  [proposed, "待接受 60s"], [forming, "凝固中 1s"],
  [{ kind: "Proposed", expiresAt: after(0) }, "处理中…"],
  [{ kind: "Forming", deadline: after(-1000) }, "处理中…"],
  [open, "黄圈·开放"], [closed, "黄圈·不开放"], [dissolved, "已消散"],
])("U13 阶段 %j 显示 %s", (phase, label) => {
  expect(phaseLabel(phase, now)).toBe(label);
});

it("U14 右栏保留服务器顺序，按会话取未读并识别创建者", () => {
  const laterId = circle("z", { creator: "me" });
  const earlierId = circle("a");
  const inbox = [inboxFor(earlierId, 3), inboxFor(circle("other"), 8)];
  expect(circleRows({ ...noRelations, circles: [laterId, earlierId] }, inbox, "me")).toEqual([
    { circle: laterId, isCreator: true, unread: 0 },
    { circle: earlierId, isCreator: false, unread: 3 },
  ]);
});

it("U14 圈邀请只取未过期来信，按到期时间升序", () => {
  const invite = (subject: Invitation["subject"], ms: number): Invitation =>
    ({ from: "other", to: "me", subject, expiresAt: after(ms) });
  const early = invite({ kind: "ToCircle", circle: "early" }, 1);
  const later = invite({ kind: "ToCircle", circle: "later" }, 5000);
  const incoming = [later, invite({ kind: "Promote" }, 10), invite({ kind: "Acquaint" }, 20),
    invite({ kind: "ToCircle", circle: "expired" }, 0), early, invite({ kind: "ToGroup", group: "group" }, 30)];
  expect(circlePrompts({ ...noRelations, incoming, outgoing: [early] }, now)).toEqual([early, later]);
  expect(incoming[0]).toBe(later);
});

it("U15 横幅区分成员、可加入与访客，无位置或离开半径时隐藏", () => {
  const member = circle("member", { members: ["owner", "me"] });
  const opening = circle("open");
  const visitor = circle("forming", { phase: forming });
  const privateCircle = circle("closed", { phase: closed });
  expect(bannerState(null, [member], "me", 4)).toEqual({ kind: "none" });
  expect(bannerState({ x: 14.51, y: 10.5 }, [member], "me", 4)).toEqual({ kind: "none" });
  expect(bannerState(center, [member], "me", 4)).toEqual({ kind: "member", circle: member });
  expect(bannerState({ x: 14.5, y: 10.5 }, [opening], "me", 4)).toEqual({ kind: "joinable", circle: opening });
  for (const c of [visitor, privateCircle]) {
    expect(bannerState(center, [c], "me", 4)).toEqual({ kind: "visitor", circle: c });
  }
});

it("U15 重叠时先比距离，再比圈 id；跳过已消散的圈", () => {
  const far = circle("a-far", { center: { x: 13, y: 10 }, members: ["me"] });
  const near = circle("b-near", { center: { x: 11, y: 10 } });
  const tie = circle("c-tie", { center: { x: 9, y: 10 } });
  const gone = circle("0-gone", { phase: dissolved });
  expect(bannerState(center, [gone, tie, far, near], "me", 4)).toEqual({ kind: "joinable", circle: near });
  expect(bannerState(center, [near, far, tie], "me", 4)).toEqual({ kind: "joinable", circle: near });
  expect(bannerState(center, [gone], "me", 4)).toEqual({ kind: "none" });
});

it("U16 私聊沿用好友、过期及屏蔽规则，位置不影响私聊", () => {
  const dm: InboxEntry = { conversation: "dm", channel: { kind: "Direct" }, unread: 0 };
  const friend = { conversation: "dm", other: "other", tier: { kind: "Permanent" } } as const;
  const relations = { ...noRelations, friends: [friend] };
  const can = (r: Relations, inbox: InboxEntry[] = [dm]) => chatWritability("dm", inbox, r, null, 4, now);
  expect(can(relations, [])).toEqual({ writable: true });
  const temp = (ms: number): Relations => ({ ...relations, friends: [{ ...friend, tier: { kind: "Temporary", expiresAt: after(ms) } }] });
  expect(can(temp(1))).toEqual({ writable: true });
  for (const r of [temp(0), temp(-1), noRelations, { ...relations, blocked: ["other"] }]) {
    expect(can(r)).toEqual({ writable: false, reason: "expiredFriend" });
  }
});

it("U16 成员在圈内（含边界）可写，圈外与未知位置只读", () => {
  const c = circle("live");
  const relations = { ...noRelations, circles: [c] };
  expect(chatWritability(c.conversation, [], relations, { x: 14.5, y: 10.5 }, 4, now)).toEqual({ writable: true });
  for (const pos of [null, { x: 14.6, y: 10.5 }]) {
    expect(chatWritability(c.conversation, [inboxFor(c)], relations, pos, 4, now)).toEqual({ writable: false, reason: "outOfCircle" });
  }
});

it("U16 已消散圈保留只读历史，离开圈、尚未同步和群分别处理", () => {
  const c = circle("gone", { phase: dissolved });
  const inbox = [inboxFor(c)];
  expect(chatWritability(c.conversation, inbox, noRelations, center, 4, now)).toEqual({ writable: false, reason: "dissolved" });
  expect(chatWritability(c.conversation, inbox, { ...noRelations, circles: [c] }, center, 4, now))
    .toEqual({ writable: false, reason: "dissolved" });
  expect(chatWritability(c.conversation, [], noRelations, center, 4, now)).toEqual({ writable: false, reason: "notMember" });
  expect(chatWritability(c.conversation, inbox, null, center, 4, now)).toEqual({ writable: false, reason: "unknown" });
  const group: InboxEntry = { conversation: "g-chat", channel: { kind: "InGroup", group: "g" }, unread: 0 };
  expect(chatWritability(group.conversation, [group], noRelations, center, 4, now)).toEqual({ writable: false, reason: "unknown" });
});

it("永久群（058）：已加入的 Active 群不看位置可发言；表决中、非成员只读", () => {
  const active = { id: "g", conversation: "g-chat", name: "组", owner: "me", members: ["me", "peer"], phase: { kind: "Active" as const } };
  const voting = { ...active, id: "v", conversation: "v-chat", phase: { kind: "Voting" as const, deadline: after(3_600_000), needed: 3 } };
  const relations: Relations = { ...noRelations, groups: [active, voting] };
  expect(chatWritability("g-chat", [], relations, null, 4, now, "me")).toEqual({ writable: true });
  expect(chatWritability("g-chat", [], relations, null, 4, now, "stranger")).toEqual({ writable: false, reason: "notMember" });
  expect(chatWritability("v-chat", [], relations, null, 4, now, "me")).toEqual({ writable: false, reason: "voting" });
  // 退到 2 人及以下自动解散：剩下的人只读（主人反馈 2026-12-08）。
  const gone = { ...active, id: "d", conversation: "d-chat", phase: { kind: "Dissolved" as const } };
  expect(chatWritability("d-chat", [], { ...noRelations, groups: [gone] }, null, 4, now, "me"))
    .toEqual({ writable: false, reason: "groupDissolved" });
});

it("U17 MP 根据基准时间恢复再扣除支出，保留小数并限制到上下界", () => {
  const ledger = { base: 50, baseAt: now, spent: 15 };
  const rules = { mpMax: 100, mpRegenPerSec: 4 };
  expect(estimateMp(ledger, now + 2500, rules)).toBe(45);
  expect(estimateMp(ledger, now + 125, rules)).toBe(35.5);
  expect(estimateMp(ledger, now + 60_000, rules)).toBe(100);
  // 满蓝后支出的新基准由数据层在扣费时给出。
  const spentAt = now + 60_000;
  expect(estimateMp({ base: 100, baseAt: spentAt, spent: 15 }, spentAt, rules)).toBe(85);
  expect(estimateMp({ ...ledger, spent: 60 }, now, rules)).toBe(0);
});

it("U18 圈名去首尾空白，按 Unicode 码点计 1–24 字", () => {
  for (const valid of ["  圈  ", "😀".repeat(24), "圈".repeat(24)]) {
    expect(circleNameError(valid)).toBeNull();
  }
  for (const invalid of ["", " \t\n ", "圈".repeat(25), "😀".repeat(25)]) {
    expect(circleNameError(invalid)).toBe("名称须为 1–24 字");
  }
});
