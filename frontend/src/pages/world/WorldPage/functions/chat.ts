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
