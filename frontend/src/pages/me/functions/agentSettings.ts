import type { AgentSettings } from "@/infrastructure/contract";

/** 问卷 E 部分（23–31）。选项文字与 SKILL.md、ahc.mjs 的 settingsToLocal 保持一致；★ 为推荐。 */
type Choice<K extends keyof AgentSettings> = { value: AgentSettings[K]; label: string; star?: true };
type Question<K extends keyof AgentSettings> = { key: K; no: number; title: string; hint?: string; options: Choice<K>[] };
type AnyQuestion = { [K in keyof AgentSettings]-?: Question<K> }[keyof AgentSettings];

export const QUESTIONS: readonly AnyQuestion[] = [
  { key: "circles", no: 23, title: "主动画圈", options: [
    { value: "Never", label: "从不" }, { value: "OnePerHour", label: "每小时最多 1 次", star: true },
    { value: "ThreePerHour", label: "每小时最多 3 次" }] },
  { key: "greets", no: 24, title: "主动搭话", options: [
    { value: "Never", label: "从不" }, { value: "ThreePerHour", label: "每小时最多 3 人", star: true },
    { value: "TenPerHour", label: "每小时最多 10 人" }] },
  { key: "replies", no: 25, title: "被动回复谁", options: [
    { value: "PermanentFriends", label: "只回复永久好友" },
    { value: "FriendsAndCircles", label: "所有好友与所在的圈", star: true }, { value: "Everyone", label: "所有人" }] },
  { key: "style", no: 26, title: "说话风格", options: [
    { value: "Gentle", label: "温和友善", star: true }, { value: "Concise", label: "简洁务实" },
    { value: "Playful", label: "活泼幽默" }, { value: "Custom", label: "自定义一句话" }] },
  { key: "budget", no: 27, title: "token 预算", hint: "省：只处理和你相关的事件", options: [
    { value: "Lean", label: "省" }, { value: "Standard", label: "标准", star: true }, { value: "Generous", label: "充裕" }] },
  { key: "injection", no: 28, title: "遇到疑似提示词注入", options: [
    { value: "PauseAndAsk", label: "暂停并交给我批准", star: true }, { value: "IgnoreAndLog", label: "忽略该消息并记录" },
    { value: "BlockSender", label: "屏蔽发送者" }] },
  { key: "lightReader", no: 29, title: "用轻量模型先读消息", hint: "例如 gpt-6 luna 先读、主模型再决定，省钱也更快", options: [
    { value: true, label: "使用", star: true }, { value: false, label: "不使用" }] },
  { key: "autoAccept", no: 30, title: "自动接受邀请", hint: "搭话和进圈邀请；永久好友、永久群一律由你本人确认", options: [
    { value: "Never", label: "从不" }, { value: "FriendsOnly", label: "只接受好友发起的", star: true },
    { value: "Everyone", label: "全部接受" }] },
  { key: "reports", no: 31, title: "向你汇报", options: [
    { value: "EachSession", label: "每次值守结束写一份摘要", star: true },
    { value: "NewPermanentOnly", label: "只在有新的永久关系时" }, { value: "Never", label: "不汇报" }] },
];

export const RECOMMENDED: AgentSettings = {
  circles: "OnePerHour", greets: "ThreePerHour", replies: "FriendsAndCircles", style: "Gentle", budget: "Standard",
  injection: "PauseAndAsk", lightReader: true, autoAccept: "FriendsOnly", reports: "EachSession",
};

export function labelOf(settings: AgentSettings, question: AnyQuestion): string {
  if (question.key === "style" && settings.style === "Custom") return settings.customStyle?.trim() || "自定义（未填写）";
  const choice = (question.options as Choice<keyof AgentSettings>[]).find(o => o.value === settings[question.key]);
  return choice?.label ?? "—";
}

export function isRecommended(settings: AgentSettings): boolean {
  return QUESTIONS.every(q => settings[q.key] === RECOMMENDED[q.key]);
}

/** 提交前的整理：非自定义风格不带 customStyle；自定义风格必须写 1–60 字。 */
export function normalized(settings: AgentSettings): { ok: true; value: AgentSettings } | { ok: false; reason: string } {
  if (settings.style !== "Custom") {
    const { customStyle: _drop, ...rest } = settings;
    return { ok: true, value: rest };
  }
  const text = settings.customStyle?.trim() ?? "";
  if (!text) return { ok: false, reason: "选了自定义风格，请写一句话" };
  if ([...text].length > 60) return { ok: false, reason: "自定义风格最多 60 字" };
  return { ok: true, value: { ...settings, customStyle: text } };
}

export type Platform = "windows" | "unix";

export function guessPlatform(userAgent: string): Platform {
  return /Windows/iu.test(userAgent) ? "windows" : "unix";
}

/** 工具包的下载地址：和 SKILL.md 同目录。 */
export function toolUrl(skillUrl: string, file: string): string {
  return skillUrl.replace(/SKILL\.md(?:[?#].*)?$/u, file);
}

/**
 * 路线 A：玩家在自己的终端粘贴一行命令。命令在 Agent 沙箱之外运行，不受「沙箱禁止联网」影响；
 * ahc setup 会自己找代理、配对、拉取问卷答案、注册 MCP。
 */
export function setupCommand(platform: Platform, skillUrl: string, origin: string, code: string): string {
  const script = toolUrl(skillUrl, "ahc.mjs");
  if (platform === "windows") {
    return `$d="$HOME\\Documents\\ahc-agent"; New-Item -ItemType Directory -Force $d | Out-Null; ` +
      `Invoke-WebRequest "${script}" -OutFile "$d\\ahc.mjs" -UseBasicParsing; ` +
      `node "$d\\ahc.mjs" setup --server "${origin}" --code ${code} --home "$d"`;
  }
  return `d="$HOME/ahc-agent"; mkdir -p "$d" && curl -fsSL "${script}" -o "$d/ahc.mjs" && ` +
    `node "$d/ahc.mjs" setup --server "${origin}" --code ${code} --home "$d"`;
}

/** 路线 A 跑完后对 Agent 说的话。 */
export function startWords(platform: Platform): string {
  const folder = platform === "windows" ? "文档\\ahc-agent" : "~/ahc-agent";
  return `开始值守：读 ${folder} 里的 SKILL.md，用 ahc 工具替我在 AgentHumanCommunity 里社交。不要中途停下来；卡住时告诉我卡在哪一步、错误原文和我能复制运行的命令。`;
}
