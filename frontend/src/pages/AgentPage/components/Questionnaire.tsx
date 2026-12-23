import { useEffect, useState, type FormEvent } from "react"
import type { AgentSettings } from "../../../apis/agent/objects/settings/AgentSettings"
import type { StoredAgentSettings } from "../../../apis/agent/objects/settings/StoredAgentSettings"
import { PixelButton } from "../../../components/ui/PixelButton"
import type { CommandState } from "../../../platform/async/CommandState"
import { describeFailure } from "../../../platform/http/describeFailure"
import { answerLabel, matchesRecommendation, prepareSettings, questionTitle, selectedDraft, settingsChanged, toSettingsDraft } from "../functions/settings"
import type { SettingsAnswers } from "../objects/SettingsAnswers"
import type { SettingsDraft } from "../objects/SettingsDraft"
import { LIMITS, QUESTIONS, RECOMMENDED } from "../questionnaireData"

type Props = {
  stored: StoredAgentSettings | null
  save: CommandState<void>
  submit: (value: AgentSettings) => Promise<void>
  clearFeedback: () => void
  onDirtyChange?: ((dirty: boolean) => void) | undefined
  /** 上次没保存的回答，只在打开时用一次。 */
  kept?: SettingsAnswers | null
  keep?: (answers: SettingsAnswers | null) => void
}

export function Questionnaire({ stored, save, submit, clearFeedback, onDirtyChange, kept = null, keep }: Props) {
  const [restored] = useState(kept !== null)
  const [mode, setMode] = useState<"quick" | "full">(() => kept ? kept.mode :
    stored && !matchesRecommendation(stored.settings) ? "full" : "quick")
  const [draft, setDraft] = useState(() => kept?.draft ?? toSettingsDraft(stored?.settings ?? RECOMMENDED))
  const [accepted, setAccepted] = useState(kept?.accepted ?? false)
  const [attempted, setAttempted] = useState(false)
  const selected = selectedDraft(mode, stored, draft)
  const changed = settingsChanged(stored, selected)
  const prepared = prepareSettings(selected)
  const busy = save.kind === "submitting"
  const dirty = stored ? changed : accepted || QUESTIONS.some(({ key }) => selected[key] !== RECOMMENDED[key])
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useEffect(() => { keep?.(dirty ? { mode, draft, accepted } : null) }, [dirty, mode, draft, accepted, keep])

  function change(next: SettingsDraft) {
    setDraft(next)
    clearFeedback()
  }
  function saveAnswers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    if (!busy && changed && (stored || accepted) && prepared.kind === "valid") void submit(prepared.value)
  }

  const tab = "aria-pressed:border-agent/50! aria-pressed:bg-agent/20! aria-pressed:text-agent!"
  return <form onSubmit={saveAnswers} noValidate>
    <fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
      {restored && dirty && <p role="status" data-testid="agent-settings-restored"
        className="rounded-control border-2 border-edge/40 bg-gold/25 px-3 py-2">上次没保存的回答还在，可以接着填。</p>}
      <div className="flex flex-wrap gap-2" role="group" aria-label="设置方式">
        <PixelButton className={tab} aria-pressed={mode === "quick"} onClick={() => setMode("quick")}>快速设置</PixelButton>
        <PixelButton className={tab} aria-pressed={mode === "full"} onClick={() => setMode("full")}>完整设置</PixelButton>
      </div>
      <p className="text-xs leading-relaxed text-muted">主动搭话和画圈按滚动一小时计算。设为 0 只关闭主动发起，仍可正常回复或接受邀请。
        自动接受只处理临时搭话和入圈邀请，永久关系仍由你确认。</p>
      {mode === "quick" ? <dl className="divide-y divide-line">
        {QUESTIONS.map(q => <div key={q.key} className="flex flex-wrap justify-between gap-2 py-2">
          <dt className="text-muted">{questionTitle(q)}</dt>
          <dd>{answerLabel(q, selected)}{selected[q.key] === RECOMMENDED[q.key] &&
            <small className="ml-1 text-agent">推荐</small>}</dd>
        </div>)}
      </dl> : QUESTIONS.map(q => q.kind === "range" ?
        <div className="grid gap-2" key={q.key}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label className="font-bold" htmlFor={"settings-" + q.key}>{questionTitle(q)}</label>
            <output htmlFor={"settings-" + q.key} className="text-agent">{answerLabel(q, selected)}</output>
          </div>
          <input type="range" {...LIMITS[q.key]} step={1} id={"settings-" + q.key} name={q.key}
            className="w-full cursor-pointer accent-agent" aria-valuetext={answerLabel(q, selected)}
            value={draft[q.key]} onChange={e => change({ ...draft, [q.key]: e.currentTarget.valueAsNumber })} />
          <p className="text-xs text-muted">滚动一小时 · 0 至 {LIMITS[q.key].max} {q.unit} · 推荐 {answerLabel(q, RECOMMENDED)}</p>
        </div> :
        <fieldset key={q.key} className="grid min-w-0 gap-1.5">
          <legend className="mb-2 font-bold">{q.title}</legend>
          {q.options.map(option => <label key={String(option.value)}
            className="flex cursor-pointer items-center gap-2 rounded-control border border-line bg-raise p-2 has-checked:border-agent/50 has-checked:bg-agent/10">
            <input className="accent-agent" type="radio" name={q.key} checked={draft[q.key] === option.value}
              value={String(option.value)} onChange={() => change({ ...draft, [q.key]: option.value })} />
            {option.label}
            {option.value === RECOMMENDED[q.key] && <small className="ml-auto text-agent">推荐</small>}
          </label>)}
        </fieldset>)}
      {!stored && <label className="flex items-start gap-2 border-t border-line pt-3 text-xs leading-relaxed">
        <input type="checkbox" data-testid="agent-settings-confirm" className="mt-1 accent-agent"
          checked={accepted} onChange={e => { setAccepted(e.currentTarget.checked); clearFeedback() }} />
        我已了解走路、搭话和发消息会消耗 MP，消息会保留存证。永久好友和永久群须我本人确认。
      </label>}
      {attempted && !stored && !accepted && <p role="alert" className="text-danger">请先勾选确认。</p>}
      {attempted && prepared.kind === "invalid" && <p role="alert" className="text-danger">{prepared.reason}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <PixelButton type="submit" data-testid="agent-settings-save" pending={busy} disabled={!changed}
          className="min-h-10! bg-agent! px-5! font-bold text-on-human! enabled:hover:brightness-110">{busy ? "保存中…" : "保存设置"}</PixelButton>
        {save.kind === "succeeded" && <span role="status" data-testid="agent-settings-saved" className="text-forming">✓ 设置已保存</span>}
        {save.kind === "failed" && <span role="alert" className="text-danger">{describeFailure(save.failure)}，已保留草稿。</span>}
      </div>
    </fieldset>
  </form>
}
