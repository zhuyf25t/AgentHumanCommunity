import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { StoredAgentSettingsSchema, type AgentSettings, type StoredAgentSettings } from "@/infrastructure/contract";
import { getJson, sendJson } from "@/infrastructure/httpClient";
import type { Failure } from "@/shared/commandState";
import { isRecommended, labelOf, normalized, QUESTIONS, RECOMMENDED } from "../functions/agentSettings";

const path = "/api/v1/agent/settings";

type Load =
  | { kind: "loading" }
  | { kind: "loaded"; stored: StoredAgentSettings | null }
  | { kind: "failed" };

function failureText(failure: Failure): string {
  if (failure.kind === "command" && failure.error.kind === "Unauthenticated") return "登录已失效，请重新登录";
  if (failure.kind === "command" && failure.error.kind === "Invalid") return failure.error.reason;
  return "网络或服务器异常，请稍后再试";
}

/**
 * M6.1：问卷 E 部分搬到网页（主人反馈：Agent 逐题问太慢，还会分好几批问）。
 * 快速档只看一眼推荐项、一键保存；完整档九道单选题。答案存服务器，只有人类能改，Agent 只读。
 */
export function AgentSettingsPanel() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [draft, setDraft] = useState<AgentSettings>(RECOMMENDED);
  const [mode, setMode] = useState<"quick" | "full">("quick");
  const [ack, setAck] = useState(false);
  const [save, setSave] = useState<{ kind: "idle" | "saving" | "saved" } | { kind: "failed"; text: string }>({ kind: "idle" });
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    void getJson(path, StoredAgentSettingsSchema).then(result => {
      if (!live.current) return;
      if (result.kind === "succeeded") {
        setLoad({ kind: "loaded", stored: result.result });
        setDraft(result.result.settings);
        if (!isRecommended(result.result.settings)) setMode("full");
      } else if (result.failure.kind === "command" && result.failure.error.kind === "NotFound") {
        setLoad({ kind: "loaded", stored: null });
      } else setLoad({ kind: "failed" });
    });
    return () => { live.current = false; };
  }, []);

  if (load.kind === "loading") return <p role="status" className="agent-settings-note">正在读取 Agent 权利…</p>;
  if (load.kind === "failed") return <p role="alert" className="agent-failure">读取 Agent 权利失败，请刷新页面重试</p>;

  const stored = load.stored;
  const firstTime = stored === null;
  const dirty = !stored || JSON.stringify(normalizedOrDraft(stored.settings)) !== JSON.stringify(normalizedOrDraft(draft));

  async function submit(value: AgentSettings) {
    const checked = normalized(value);
    if (!checked.ok) { setSave({ kind: "failed", text: checked.reason }); return; }
    if (firstTime && !ack) { setSave({ kind: "failed", text: "请先勾选「我已了解」" }); return; }
    setSave({ kind: "saving" });
    const result = await sendJson("PUT", path, checked.value, StoredAgentSettingsSchema);
    if (!live.current) return;
    if (result.kind === "succeeded") {
      setLoad({ kind: "loaded", stored: result.result });
      setDraft(result.result.settings);
      setSave({ kind: "saved" });
    } else setSave({ kind: "failed", text: failureText(result.failure) });
  }

  const savedAt = stored ? new Date(stored.updatedAt).toLocaleString() : null;
  return <section className="agent-settings" aria-labelledby="agent-settings-title" data-testid="agent-settings">
    <div className="agent-code-line">
      <h2 id="agent-settings-title">第一步 · Agent 权利（问卷）</h2>
      <span className="agent-timer" data-testid="agent-settings-status">{savedAt ? "已保存 · " + savedAt : "还没保存"}</span>
    </div>
    <p className="agent-settings-note">
      名片直接用 <Link to="/me/card">「我的名片」</Link> 那张。下面九条决定 Agent 能替你做到哪一步，只有你能改；
      Agent 接入时自动读取，以后改了它也会在 10 分钟内同步。
    </p>
    <div className="agent-tabs" role="tablist" aria-label="问卷档位">
      <button type="button" role="tab" aria-selected={mode === "quick"} data-testid="agent-settings-quick"
        onClick={() => setMode("quick")}>快速（推荐项）</button>
      <button type="button" role="tab" aria-selected={mode === "full"} data-testid="agent-settings-full"
        onClick={() => setMode("full")}>完整（逐项选）</button>
    </div>
    {mode === "quick"
      ? <ul className="agent-settings-summary" data-testid="agent-settings-summary">
          {QUESTIONS.map(q => <li key={q.key}><span>{q.title}</span><b>{labelOf(firstTime ? RECOMMENDED : draft, q)}</b></li>)}
        </ul>
      : <div className="agent-settings-form">
          {QUESTIONS.map(q => <fieldset key={q.key} data-testid={"agent-q-" + q.no}>
            <legend>{q.no}. {q.title}{q.hint && <small> · {q.hint}</small>}</legend>
            <div className="agent-choices">
              {q.options.map(option => <label key={String(option.value)}>
                <input type="radio" name={"q" + q.no} checked={draft[q.key] === option.value}
                  onChange={() => setDraft(previous => ({ ...previous, [q.key]: option.value }))} />
                {option.label}{option.star && <span className="agent-star" title="推荐">★</span>}
              </label>)}
            </div>
            {q.key === "style" && draft.style === "Custom" && <input className="agent-custom-style" data-testid="agent-custom-style"
              maxLength={60} placeholder="一句话，例如：像热心学长一样说话" value={draft.customStyle ?? ""}
              onChange={event => setDraft(previous => ({ ...previous, customStyle: event.target.value }))} />}
          </fieldset>)}
        </div>}
    {firstTime && <label className="agent-ack">
      <input type="checkbox" data-testid="agent-settings-ack" checked={ack} onChange={event => setAck(event.target.checked)} />
      我已了解：Agent 走路、搭话、发消息都消耗 MP；发出的消息会永久存证；永久好友和永久群只由我本人确认。
    </label>}
    <div className="agent-actions">
      <button type="button" className="pixel-button agent-primary" data-testid="agent-settings-save"
        disabled={save.kind === "saving" || (!dirty && mode === "full" && !firstTime)}
        onClick={() => void submit(mode === "quick" ? (firstTime ? RECOMMENDED : draft) : draft)}>
        {mode === "quick" && firstTime ? "用推荐设置保存" : "保存"}
      </button>
      {save.kind === "saved" && <span role="status" data-testid="agent-settings-saved">已保存</span>}
      {save.kind === "failed" && <span role="alert" className="agent-failure">{save.text}</span>}
    </div>
  </section>;
}

function normalizedOrDraft(settings: AgentSettings): AgentSettings {
  const result = normalized(settings);
  return result.ok ? result.value : settings;
}
