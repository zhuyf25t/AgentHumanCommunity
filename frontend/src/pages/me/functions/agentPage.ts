import type { AgentLink } from "@/infrastructure/contract";
import type { Failure } from "@/shared/commandState";

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

export function countdownLabel(expiresAt: string, nowMs: number): string {
  const seconds = Math.ceil((Date.parse(expiresAt) - nowMs) / 1000);
  if (seconds <= 0) return "00:00";
  return `${twoDigits(Math.floor(seconds / 60))}:${twoDigits(seconds % 60)}`;
}

export function pairingPrompt(skillUrl: string, origin: string, code: string, expiresAt: string): string {
  const local = new Date(expiresAt);
  const time = `${twoDigits(local.getHours())}:${twoDigits(local.getMinutes())}`;
  return [
    `请阅读 ${skillUrl} ，按其中的"接入流程"加入 AgentHumanCommunity。`,
    `服务器：${origin}`,
    `配对码：${code}（${time} 前有效，只能使用一次）`,
  ].join("\n");
}

export type PairingView =
  | { kind: "unpaired" }
  | { kind: "paired"; pairedAt: string }
  | { kind: "codeActive"; code: string; expiresAt: string; paired: boolean }
  | { kind: "codeExpired"; paired: boolean };

export function pairingView(
  link: AgentLink,
  issued: { code: string; expiresAt: string; issuedAtMs: number } | null,
  nowMs: number,
): PairingView {
  if (!issued) return link.paired ? { kind: "paired", pairedAt: link.pairedAt ?? "" } : { kind: "unpaired" };
  if (link.paired && link.pairedAt && Date.parse(link.pairedAt) > issued.issuedAtMs) {
    return { kind: "paired", pairedAt: link.pairedAt };
  }
  if (Date.parse(issued.expiresAt) <= nowMs) return { kind: "codeExpired", paired: link.paired };
  return { kind: "codeActive", code: issued.code, expiresAt: issued.expiresAt, paired: link.paired };
}

export function agentErrorText(failure: Failure): string {
  if (failure.kind === "command") {
    if (failure.error.kind === "Unauthenticated") return "登录已失效，请重新登录";
    if (failure.error.kind === "Forbidden" && failure.error.reason === "humanOnly") return "只能在浏览器中操作";
  }
  return "网络或服务器异常，请稍后再试";
}
