// 用户列表上「我和 TA 的关系」：名片上一眼看出谁已经是好友、谁在等我回应。
import type { Relations } from "@/infrastructure/contract";

export type RelationTag =
  | { kind: "permanent" }
  | { kind: "temporary" }
  | { kind: "incoming" }   // TA 向我搭话 / 请求升级，等我处理
  | { kind: "outgoing" }   // 我向 TA 搭话，等 TA 回应
  | { kind: "blocked" };

export const relationText: Readonly<Record<RelationTag["kind"], string>> = {
  permanent: "永久好友",
  temporary: "临时好友",
  incoming: "TA 在等你回应",
  outgoing: "已搭话 · 等 TA 回应",
  blocked: "已屏蔽",
};

/** 优先级：屏蔽 > 待我处理 > 好友 > 我发出的请求。只看好友 / 搭话 / 升级，不看圈和群邀请。 */
export function relationTo(relations: Relations | null | undefined, accountId: string): RelationTag | null {
  if (!relations) return null;
  if (relations.blocked.includes(accountId)) return { kind: "blocked" };
  const personal = (subject: { kind: string }) => subject.kind === "Acquaint" || subject.kind === "Promote";
  if (relations.incoming.some(i => i.from === accountId && personal(i.subject))) return { kind: "incoming" };
  const friend = relations.friends.find(f => f.other === accountId);
  if (friend) return { kind: friend.tier.kind === "Permanent" ? "permanent" : "temporary" };
  if (relations.outgoing.some(i => i.to === accountId && personal(i.subject))) return { kind: "outgoing" };
  return null;
}

/** 好友的私聊会话（名片上的「私聊」直达）；不是好友或已屏蔽时为 null。 */
export function friendConversation(relations: Relations | null | undefined, accountId: string): string | null {
  if (!relations || relations.blocked.includes(accountId)) return null;
  return relations.friends.find(f => f.other === accountId)?.conversation ?? null;
}
