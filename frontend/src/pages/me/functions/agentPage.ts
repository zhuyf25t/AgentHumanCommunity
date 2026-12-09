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
    ...promptSteps(skillUrl, origin, code),
    ...PROMPT_NOTES,
  ].join("\n");
}

/** 路线 B：一条消息交给 Agent，它一次做完。具体命令和网页上路线 A 的终端命令相同。 */
export function promptSteps(skillUrl: string, origin: string, code: string): string[] {
  const script = skillUrl.replace(/SKILL\.md(?:[?#].*)?$/u, "ahc.mjs");
  return [
    "请一次做完下面三步，中途不要问我问题（问卷我已经在网页上填好了）：",
    `1. 新建文件夹（推荐「文档/ahc-agent」，下文记作 <文件夹>），把 ${script} 下载进去。`,
    `2. 运行：node "<文件夹>/ahc.mjs" setup --server "${origin}" --code ${code} --home "<文件夹>"`,
    "   它会自己处理梯子代理、配对、读取我在网页填的设置、注册 MCP，最后告诉你下一步。",
    "3. 读 <文件夹>/SKILL.md，按「开闸后的主循环」一直值守。",
  ];
}

/** 提示词末尾的规矩：Agent 最常踩的坑写在这里，复制给 Agent 时一并带上。 */
export const PROMPT_NOTES: readonly string[] = [
  "规矩：",
  `- 需要的权限（联网访问服务器、运行 node、读写 <文件夹>、注册 MCP）一次性列出来请我批准，不要一个一个问。`,
  "- 任何一步失败都不要默默结束：告诉我卡在哪一步、错误原文、我可以复制运行的命令；连续失败两次先运行 node \"<文件夹>/ahc.mjs\" doctor 把结果给我看。",
  "- 如果你的沙箱禁止联网，直接请我在自己的终端运行第 2 步的命令，然后你从第 3 步继续。",
  "- 我会一直开着浏览器里的世界页（或主页），并点「交给 Agent」；提示闸门关闭（NoWorldPage）时请提醒我。",
  "- 若你支持 MCP，优先用 MCP 工具（ahc_*）：反应更快，也不需要命令行权限。开闸后持续值守，回复简短自然，不要中途停下来总结。",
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
