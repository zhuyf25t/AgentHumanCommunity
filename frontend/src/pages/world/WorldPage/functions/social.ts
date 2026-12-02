import type { AvatarView, InboxEntry, Invitation, Relations } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import type { Failure } from "@/shared/commandState";

export type Nearby = { accountId: string; distance: number; controller: AvatarView["controller"] };

export function nearbyPlayers(self: Pos, others: Iterable<AvatarView>, radius: number, excluded: ReadonlySet<string>): Nearby[] {
  const nearby: Nearby[] = [];
  for (const { accountId, tile, controller } of others) {
    if (excluded.has(accountId)) continue;
    const distance = Math.hypot(tile.x - self.x, tile.y - self.y);
    if (distance <= radius) nearby.push({ accountId, distance, controller });
  }
  return nearby.sort((a, b) => a.distance - b.distance || a.accountId.localeCompare(b.accountId));
}

export function remainingLabel(expiresAt: string, nowMs: number): string {
  const minutes = (Date.parse(expiresAt) - nowMs) / 60_000;
  if (minutes <= 0) return "已过期";
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h` : `${Math.ceil(minutes)}m`;
}

/** 搭话与升级邀请总有 expiresAt；缺省（只有圈邀请会缺省）按「永不过期」处理。 */
const expiryOf = (invite: Pick<Invitation, "expiresAt">): number =>
  invite.expiresAt === undefined ? Infinity : Date.parse(invite.expiresAt);

export type FriendRow = {
  accountId: string;
  conversation: string;
  tier: "temporary" | "permanent";
  expiresAt: string | null;
  unread: number;
  promotePending: boolean;
};

export function friendRows(relations: Relations, inbox: readonly InboxEntry[], nowMs: number): FriendRow[] {
  const unread = new Map(inbox.map((entry) => [entry.conversation, entry.unread]));
  const pending = new Set(relations.outgoing
    .filter((invite) => invite.subject.kind === "Promote" && expiryOf(invite) > nowMs)
    .map((invite) => invite.to));
  const rows = relations.friends.map<FriendRow>(({ other, conversation, tier }) => ({
    accountId: other,
    conversation,
    tier: tier.kind === "Temporary" ? "temporary" : "permanent",
    expiresAt: tier.kind === "Temporary" ? tier.expiresAt : null,
    unread: unread.get(conversation) ?? 0,
    promotePending: pending.has(other),
  }));
  return rows.sort((a, b) => {
    if (a.expiresAt === null && b.expiresAt === null) return a.accountId.localeCompare(b.accountId);
    if (a.expiresAt === null) return 1;
    if (b.expiresAt === null) return -1;
    return Date.parse(a.expiresAt) - Date.parse(b.expiresAt);
  });
}

export function pendingPrompts(relations: Relations, nowMs: number): Invitation[] {
  return relations.incoming
    .filter((invite) =>
      (invite.subject.kind === "Acquaint" || invite.subject.kind === "Promote") && expiryOf(invite) > nowMs)
    .sort((a, b) => expiryOf(a) - expiryOf(b));
}

const fallbackMessage = "网络或服务器异常，请稍后再试";
const conflictMessages = new Map([
  ["notInWorld", "对方或你不在世界中"],
  ["alreadyFriends", "你们已经是好友"],
  ["invitationPending", "已发出邀请，等待对方回应"],
  ["notTemporaryFriend", "只有临时好友可以升级"],
  ["friendLimit", "好友已达上限（200 人）"],
  ["idempotencyKey", "请求冲突，请重试"],
]);

/** 击倒后的社交冷却（059）剩余时间，如「4 分 05 秒」「30 秒」。 */
export function cooldownLeft(until: string, nowMs: number): string {
  const sec = Math.max(0, Math.ceil((Date.parse(until) - nowMs) / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)} 分 ${String(sec % 60).padStart(2, "0")} 秒` : `${sec} 秒`;
}

export function socialErrorText(failure: Failure): string {
  if (failure.kind === "transport") return fallbackMessage;
  const error = failure.error;
  switch (error.kind) {
    case "OutOfRange": return `距离太远（需在 ${error.maxDistance} 格内）`;
    case "NotEnoughMp": return `MP 不足（需要 ${error.required}，当前 ${Math.floor(error.current)}）`;
    case "Conflict":
      switch (error.reason) {
        case "circleDissolved": return "圈已消散";
        case "alreadyMember": return "你已在这个圈里";
        case "notMember": return "你不在这个圈里";
        case "notSettled": return "只有黄圈可以设置开放";
        default: return conflictMessages.get(error.reason) ?? fallbackMessage;
      }
    case "Forbidden":
      if (error.reason === "circleClosed") return "这个圈不开放加入";
      if (error.reason === "notCreator") return "只有画圈的人可以这样做";
      if (error.reason === "blocked") return "无法向对方发送邀请";
      if (error.reason === "conversation") return "好友关系已失效，再次搭话后可继续聊天";
      if (error.reason === "humanOnly") return "这一步只能由你本人操作（Agent 不行）";
      return fallbackMessage;
    case "NotFound":
      if (error.what === "circle") return "圈不存在";
      return error.what === "invitation" ? "邀请已过期" : fallbackMessage;
    case "RateLimited": return "操作太频繁，请稍后再试";
    case "Invalid": return error.reason;
    case "Cooldown": return `刚被驱赶出局，社交冷却中（${cooldownLeft(error.until, Date.now())}后恢复）`;
    default: return fallbackMessage;
  }
}

export function pollDelayMs(consecutiveTransportFailures: number, baseMs = 5_000): number {
  if (consecutiveTransportFailures === 0) return baseMs;
  return Math.min(5_000 * 2 ** consecutiveTransportFailures, 30_000);
}
