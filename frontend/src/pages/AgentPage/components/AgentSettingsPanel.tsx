import { useCallback } from "react"
import { Link } from "react-router"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import { getSessionVersion } from "../../../app/session/sessionStore"
import { PixelButton } from "../../../components/ui/PixelButton"
import { describeFailure } from "../../../platform/http/describeFailure"
import { useAgentSettings } from "../hooks/useAgentSettings"
import type { SettingsAnswers } from "../objects/SettingsAnswers"
import { keepAnswers, recallAnswers } from "../stores/settingsDraftStore"
import { Questionnaire } from "./Questionnaire"

export function AgentSettingsPanel({ accountId, onDirtyChange }: {
  accountId: AccountId
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { settings, save, reload, submit, clearFeedback } = useAgentSettings(accountId)
  const version = getSessionVersion()
  const base = settings.kind === "ready" ? settings.data.updatedAt : null
  const keep = useCallback((answers: SettingsAnswers | null) =>
    keepAnswers(answers && { accountId, version, base, answers }), [accountId, version, base])
  if (settings.kind === "idle" || settings.kind === "loading") return <p role="status">正在读取 Agent 设置…</p>
  if (settings.kind === "failed") return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
    无法读取设置，{describeFailure(settings.failure)}
    <PixelButton onClick={reload}>重试读取设置</PixelButton>
  </div>
  const stored = settings.kind === "ready" ? settings.data : null
  return <section aria-label="设置问卷" className="grid min-w-0 gap-3 rounded-panel border-2 border-edge/70 bg-panel-solid p-4 shadow-pixel sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">Agent 设置</h2>
      <p className="text-xs text-muted">{stored ? "已保存 · " + new Date(stored.updatedAt).toLocaleString() : "还没保存"}</p>
    </header>
    <p className="text-xs leading-relaxed text-muted">
      只有你本人能修改。Agent 接入时读取设置，持续运行的 MCP 客户端约每 10 分钟同步一次。
      公开资料请到<Link className="underline" to="/me/card">我的名片</Link>修改。关闭设置会丢弃未保存的草稿。
    </p>
    <Questionnaire key={stored?.updatedAt ?? "first"} stored={stored} save={save}
      submit={submit} clearFeedback={clearFeedback} onDirtyChange={onDirtyChange}
      kept={recallAnswers(accountId, version, base)} keep={keep} />
  </section>
}
