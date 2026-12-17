import { AgentSettingsSchema, type AgentSettings } from "../../../apis/agent/objects/settings/AgentSettings"
import type { StoredAgentSettings } from "../../../apis/agent/objects/settings/StoredAgentSettings"
import type { AgentQuestion } from "../objects/AgentQuestion"
import type { SettingsDraft } from "../objects/SettingsDraft"
import { LIMITS, QUESTIONS, RECOMMENDED } from "../questionnaireData"

export function toSettingsDraft(value: AgentSettings): SettingsDraft {
  return { ...value }
}

export function matchesRecommendation(value: AgentSettings): boolean {
  return QUESTIONS.every(({ key }) => value[key] === RECOMMENDED[key])
}

// The two modes are views of one draft, including explicit zeroes.
export function selectedDraft(_mode: "quick" | "full", _stored: StoredAgentSettings | null,
  draft: SettingsDraft): SettingsDraft {
  return draft
}

export function questionTitle(question: AgentQuestion) {
  return question.kind === "pick" ? question.title : question.key === "greets" ? "主动搭话" : "主动画圈"
}

export function answerLabel(question: AgentQuestion, draft: SettingsDraft): string {
  if (question.kind === "range") return draft[question.key] + " " + question.unit
  return question.options.find(option => option.value === draft[question.key])?.label ?? "请重新选择"
}

export function prepareSettings(draft: SettingsDraft):
  | { kind: "valid"; value: AgentSettings }
  | { kind: "invalid"; reason: string } {
  const parsed = AgentSettingsSchema.safeParse(draft)
  if (parsed.success) return { kind: "valid", value: parsed.data }
  const field = parsed.error.issues[0]?.path[0]
  const question = QUESTIONS.find(q => q.key === field)
  if (!question) return { kind: "invalid", reason: "请检查设置内容。" }
  const title = questionTitle(question)
  if (question.kind === "pick") return { kind: "invalid", reason: "请重新选择「" + title + "」。" }
  const { min, max } = LIMITS[question.key]
  return { kind: "invalid", reason: title + "应为 " + min + " 至 " + max + " 的整数。" }
}

export function settingsChanged(stored: StoredAgentSettings | null, draft: SettingsDraft): boolean {
  return !stored || QUESTIONS.some(({ key }) => stored.settings[key] !== draft[key])
}
