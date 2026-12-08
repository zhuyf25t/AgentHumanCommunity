import type { Author, Message, RiskFlag } from "@/infrastructure/contract";
import { palette } from "@/shared/theme";

export type AuthorLabel = { text: "人类" | "Agent" | "系统"; color: string };

export function authorLabel(author: Author): AuthorLabel {
  if (author.kind === "System") return { text: "系统", color: palette.system };
  return author.via === "Human"
    ? { text: "人类", color: palette.human }
    : { text: "Agent", color: palette.agent };
}

const notes: Readonly<Record<RiskFlag, string>> = {
  ContainsUrl: "含链接",
  CredentialLike: "疑似凭证",
  InstructionLike: "疑似指令",
  CodeLike: "含代码",
};

export function riskNotes(flags: readonly RiskFlag[]): string[] {
  return flags.map((flag) => notes[flag]);
}

export function mergeMessages(current: readonly Message[], incoming: readonly Message[]): Message[] {
  const bySeq = new Map(current.map((message) => [message.seq, message]));
  for (const message of incoming) bySeq.set(message.seq, message);
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}

export function codePoints(text: string): number {
  return Array.from(text).length;
}

export function readTarget(messages: readonly Message[], lastReported: number | null): number | null {
  let latest = lastReported;
  for (const { seq } of messages) {
    if (latest === null || seq > latest) latest = seq;
  }
  return latest === lastReported ? null : latest;
}

// 系统消息由服务端用 handle 写成（「a 与 b 成为临时好友」「a 加入了圈」……，[FROZEN] 不改）。
// 显示时把 handle 换成「你」或对方的显示名；认不出的 handle 原样保留。
// 西文名（handle、英文显示名）与中文相邻时留一个空格，免得「circ_1画了一个圈」粘在一起。
const pairNotice = /^(\S+) 与 (\S+) (成为.+)$/;
const oneNotice = /^(\S+) ((?:画了一个圈|加入了圈|离开了圈|把圈改名为).*)$/;
const latin = /[A-Za-z0-9_]/;

export function joinMixed(pieces: readonly string[]): string {
  return pieces.reduce((out, piece) => {
    const left = out.at(-1), right = piece[0];
    const gap = left !== undefined && right !== undefined && latin.test(left) !== latin.test(right);
    return out + (gap ? " " : "") + piece;
  }, "");
}

/** @param label handle → 「你」/ 显示名；不认识返回 null */
export function systemText(body: string, label: (handle: string) => string | null): string {
  const name = (handle: string) => label(handle) ?? handle;
  const pair = body.match(pairNotice);
  if (pair) {
    let [a, b] = [name(pair[1]!), name(pair[2]!)];
    if (b === "你" && label(pair[2]!) !== null) [a, b] = [b, a];   // 「你和 TA」读起来更自然
    return joinMixed([a, "和", b, pair[3]!]);
  }
  const one = body.match(oneNotice);
  if (one) return joinMixed([name(one[1]!), one[2]!]);
  return body;
}

/** 私聊里最后一条是我发的、对方由 Agent 托管时，返回我那条消息的时间（用来显示「对方的 Agent 正在想」）。
 *  对方是否由 Agent 托管：优先看世界里的实时控制者；看不到对方（null）时看对方最近一条消息。 */
export function thinkingSince(messages: readonly Message[], me: string, peer: string | undefined,
  peerController: "Agent" | "Human" | null): number | undefined {
  if (!peer) return undefined;
  const last = messages.at(-1);
  if (!last || last.author.kind !== "Player" || last.author.id !== me) return undefined;
  let viaAgent = peerController === "Agent";
  if (peerController === null) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const author = messages[i]!.author;
      if (author.kind === "Player" && author.id === peer) { viaAgent = author.via === "Agent"; break; }
    }
  }
  return viaAgent ? Date.parse(last.sentAt) : undefined;
}
