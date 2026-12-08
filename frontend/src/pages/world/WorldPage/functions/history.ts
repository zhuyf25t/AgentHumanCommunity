// 清空聊天记录（主人反馈 2026-12-08）：只对自己生效，消息链与对方的记录都不变。
import type { InboxEntry, Message } from "@/infrastructure/contract";

/** 清空到哪一条：本机已加载的最后一条与收件箱预览的最后一条取大；之后才到的消息不受影响。 */
export function clearPoint(local: readonly Message[] | undefined, entry: InboxEntry | undefined): number {
  let upTo = entry?.last?.seq ?? 0;
  for (const message of local ?? []) upTo = Math.max(upTo, message.seq);
  return upTo;
}

/** 服务器确认清空到 clearedTo 之后，本机也只留更新的消息，并把这段会话视为已经翻到开头。 */
export function forgetUpTo(messages: readonly Message[] | undefined, clearedTo: number): readonly Message[] {
  return (messages ?? []).filter((message) => message.seq > clearedTo);
}

/** 与服务器一致：清空点之后没有新消息的会话不再出现在消息列表里。 */
export function inboxAfterClear(inbox: readonly InboxEntry[], conversation: string, clearedTo: number): InboxEntry[] {
  return inbox.filter((entry) => entry.conversation !== conversation || (entry.last?.seq ?? 0) > clearedTo);
}
