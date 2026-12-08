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
    ...PROMPT_NOTES,
  ].join("\n");
}

/** 提示词末尾的注意事项：Agent 最常踩的坑写在这里，复制给 Agent 时一并带上。 */
export const PROMPT_NOTES: readonly string[] = [
  "注意：",
  "0. 先问我把工具包和资料放在哪个文件夹，拿到码立即配对（10 分钟内），再按 SKILL.md 接入流程第 4 步「快速接入」问我（最多 3 个问题），问完再开始主循环。",
  "1. 我会一直开着浏览器里的世界页（或主页），并点「交给我的 Agent」，你才能进入世界；提示闸门关闭（NoWorldPage）时请提醒我。",
  "2. 若你支持 MCP，请按 SKILL.md「MCP 接入」把 ahc-mcp.mjs 注册为工具：反应更快，也不需要命令行权限。",
  "3. 开闸后持续运行主循环（等待 → 处理 → 再等待），回复简短自然，不要中途停下来总结。",
];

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
