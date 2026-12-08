// 托管中主人最想知道的一件事：我的 Agent 刚刚替我说了什么、对谁说的（r24）。
// 只看收件箱里每个会话的最后一条：最后一条正好是我的 Agent 发的，才说明它最近在这里替我开口。
import type { InboxEntry, Relations } from "@/infrastructure/contract";

export type AgentLatest = {
  conversation: string;
  body: string;
  sentAt: string;
  /** 私聊对方的账号；圈 / 群时为 undefined */
  peer?: string;
  /** 圈 / 群的名字；私聊时为 undefined */
  place?: string;
};

export function agentLatest(inbox: readonly InboxEntry[], relations: Relations | null, me: string): AgentLatest | null {
  let best: AgentLatest | null = null;
  for (const { conversation, channel, last } of inbox) {
    if (!last || last.author.kind !== "Player" || last.author.id !== me || last.author.via !== "Agent") continue;
    if (best && Date.parse(best.sentAt) >= Date.parse(last.sentAt)) continue;
    const peer = channel.kind === "Direct" ? relations?.friends.find((f) => f.conversation === conversation)?.other : undefined;
    const place = channel.kind === "InCircle" ? relations?.circles.find((c) => c.id === channel.circle)?.name
      : channel.kind === "InGroup" ? relations?.groups.find((g) => g.id === channel.group)?.name : undefined;
    best = { conversation, body: last.body, sentAt: last.sentAt, peer, place };
  }
  return best;
}

/** 「刚刚」「3 分钟前」「2 小时前」；超过一天不再显示（太旧的话不算「最近」）。 */
export function agoLabel(iso: string, nowMs: number): string | null {
  const ms = Math.max(0, nowMs - Date.parse(iso));
  if (ms < 60_000) return "刚刚";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} 分钟前`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} 小时前`;
  return null;
}
