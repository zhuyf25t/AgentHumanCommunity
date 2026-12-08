import type { Circle, CirclePhase, GameRules, InboxEntry, Invitation, Relations } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import { palette } from "@/shared/theme";
import { codePoints } from "./chat";

export type CircleStyle = { color: string; dashed: boolean; fillAlpha: number };

export function circleStyle(phase: CirclePhase): CircleStyle | null {
  switch (phase.kind) {
    case "Proposed": return { color: palette.circleProposed, dashed: true, fillAlpha: 0 };
    case "Forming": return { color: palette.circleForming, dashed: false, fillAlpha: 0 };
    case "Settled": return { color: palette.circleSettled, dashed: false, fillAlpha: phase.openness === "Open" ? 0.18 : 0.08 };
    case "Dissolved": return null;
  }
}

export function circleCenter(circle: Circle): Pos {
  return { x: circle.center.x + 0.5, y: circle.center.y + 0.5 };
}

function distanceToCenter(pos: Pos, circle: Circle): number {
  const center = circleCenter(circle);
  return Math.hypot(pos.x - center.x, pos.y - center.y);
}

export function insideCircle(pos: Pos, circle: Circle, radius: number): boolean {
  return distanceToCenter(pos, circle) <= radius;
}

export function phaseLabel(phase: CirclePhase, nowMs: number): string {
  switch (phase.kind) {
    case "Dissolved": return "已消散";
    case "Settled": return phase.openness === "Open" ? "黄圈·开放" : "黄圈·不开放";
    case "Proposed":
    case "Forming": {
      const deadline = phase.kind === "Proposed" ? phase.expiresAt : phase.deadline;
      const seconds = Math.ceil((Date.parse(deadline) - nowMs) / 1000);
      if (seconds <= 0) return "处理中…";
      return `${phase.kind === "Proposed" ? "待接受" : "凝固中"} ${seconds}s`;
    }
  }
}

export type CircleRow = { circle: Circle; unread: number; isCreator: boolean };

export function circleRows(relations: Relations, inbox: readonly InboxEntry[], me: string): CircleRow[] {
  const unread = new Map(inbox.map((entry) => [entry.conversation, entry.unread]));
  return relations.circles.map((circle) => ({
    circle, unread: unread.get(circle.conversation) ?? 0, isCreator: circle.creator === me,
  }));
}

/** 邀请的过期时刻（毫秒）。圈邀请没有 expiresAt（直到圈解散，README §18.9）→ Infinity。 */
export function inviteExpiryMs(invite: Pick<Invitation, "expiresAt">): number {
  return invite.expiresAt === undefined ? Infinity : Date.parse(invite.expiresAt);
}

export function circlePrompts(relations: Relations, nowMs: number): Invitation[] {
  return relations.incoming
    .filter((invite) => invite.subject.kind === "ToCircle" && inviteExpiryMs(invite) > nowMs)
    .sort((a, b) => inviteExpiryMs(a) - inviteExpiryMs(b));
}

export type BannerState =
  | { kind: "none" }
  | { kind: "member"; circle: Circle }
  | { kind: "joinable"; circle: Circle }
  | { kind: "visitor"; circle: Circle };

export function bannerState(pos: Pos | null, nearby: readonly Circle[], me: string, radius: number): BannerState {
  if (pos === null) return { kind: "none" };
  let nearest: Circle | null = null;
  let nearestDistance = Infinity;
  for (const circle of nearby) {
    if (circle.phase.kind === "Dissolved") continue;
    const distance = distanceToCenter(pos, circle);
    if (distance <= radius &&
        (distance < nearestDistance || (distance === nearestDistance && nearest !== null && circle.id < nearest.id))) {
      nearest = circle;
      nearestDistance = distance;
    }
  }
  if (nearest === null) return { kind: "none" };
  if (nearest.members.includes(me)) return { kind: "member", circle: nearest };
  if (nearest.phase.kind === "Settled" && nearest.phase.openness === "Open") return { kind: "joinable", circle: nearest };
  return { kind: "visitor", circle: nearest };
}

export type Writability =
  | { writable: true }
  | { writable: false; reason: "expiredFriend" | "outOfCircle" | "dissolved" | "groupDissolved" | "notMember" | "voting" | "unknown" };

/** 永久群（058）不看位置：已加入的 Active 群在圈外、主页都能发言；表决中和非成员只读。 */
export function chatWritability(conversation: string, inbox: readonly InboxEntry[], relations: Relations | null,
  localPos: Pos | null, radius: number, nowMs: number, me?: string | null): Writability {
  if (relations === null) return { writable: false, reason: "unknown" };
  const group = relations.groups.find((item) => item.conversation === conversation);
  if (group) {
    if (group.phase.kind === "Voting") return { writable: false, reason: "voting" };
    if (group.phase.kind === "Dissolved") return { writable: false, reason: "groupDissolved" };   // 退到 2 人及以下自动解散
    return me && !group.members.includes(me) ? { writable: false, reason: "notMember" } : { writable: true };
  }
  const friend = relations.friends.find((item) => item.conversation === conversation);
  if (friend) {
    const active = friend.tier.kind === "Permanent" || Date.parse(friend.tier.expiresAt) > nowMs;
    return active && !relations.blocked.includes(friend.other)
      ? { writable: true } : { writable: false, reason: "expiredFriend" };
  }
  const circle = relations.circles.find((item) => item.conversation === conversation);
  if (circle) {
    if (circle.phase.kind === "Dissolved") return { writable: false, reason: "dissolved" };
    return localPos && insideCircle(localPos, circle, radius)
      ? { writable: true } : { writable: false, reason: "outOfCircle" };
  }
  const entry = inbox.find((item) => item.conversation === conversation);
  switch (entry?.channel.kind) {
    case "Direct": return { writable: false, reason: "expiredFriend" };
    case "InCircle": return { writable: false, reason: "dissolved" };
    case "InGroup": return { writable: false, reason: "unknown" };
    default: return { writable: false, reason: "notMember" };
  }
}

export function estimateMp(ledger: { base: number; baseAt: number; spent: number }, nowMs: number,
  rules: Pick<GameRules, "mpMax" | "mpRegenPerSec">): number {
  const regenerated = rules.mpRegenPerSec * (nowMs - ledger.baseAt) / 1000;
  return Math.max(0, Math.min(rules.mpMax, ledger.base + regenerated - ledger.spent));
}

export function circleNameError(name: string): string | null {
  const length = codePoints(name.trim());
  return length >= 1 && length <= 24 ? null : "名称须为 1–24 字";
}
