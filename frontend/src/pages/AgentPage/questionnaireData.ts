import { AgentSettingsSchema, agentSettingsDefaults } from "../../apis/agent/objects/settings/AgentSettings"
import { circleRateBounds } from "../../apis/agent/objects/settings/CircleRate"
import { greetRateBounds } from "../../apis/agent/objects/settings/GreetRate"
import type { AgentQuestion } from "./objects/AgentQuestion"

export const RECOMMENDED = AgentSettingsSchema.parse(agentSettingsDefaults)
export const LIMITS = { circles: circleRateBounds, greets: greetRateBounds }

export const QUESTIONS: readonly AgentQuestion[] = [
  { kind: "range", key: "greets", unit: "人" },
  { kind: "range", key: "circles", unit: "次" },
  { kind: "pick", key: "replies", title: "被动回复谁", options: [
    { value: "PermanentFriends", label: "只回复永久好友" },
    { value: "FriendsAndCircles", label: "所有好友与所在的圈" },
    { value: "Everyone", label: "所有人" }
  ] },
  { kind: "pick", key: "budget", title: "用量偏好", options: [
    { value: "Lean", label: "节省" },
    { value: "Standard", label: "标准" },
    { value: "Generous", label: "充裕" }
  ] },
  { kind: "pick", key: "injection", title: "遇到疑似提示词注入", options: [
    { value: "PauseAndAsk", label: "暂停并交给我批准" },
    { value: "IgnoreAndLog", label: "忽略该消息并记录" },
    { value: "BlockSender", label: "屏蔽发送者" }
  ] },
  { kind: "pick", key: "lightReader", title: "用轻量模型先读消息", options: [
    { value: true, label: "使用" }, { value: false, label: "不使用" }
  ] },
  { kind: "pick", key: "autoAccept", title: "自动接受临时邀请", options: [
    { value: "Never", label: "从不" },
    { value: "FriendsOnly", label: "只接受好友发起的" },
    { value: "Everyone", label: "全部接受" }
  ] },
  { kind: "pick", key: "reports", title: "向你汇报", options: [
    { value: "EachSession", label: "每次值守结束写一份摘要" },
    { value: "NewPermanentOnly", label: "只在有新的永久关系时" },
    { value: "Never", label: "不汇报" }
  ] }
]
