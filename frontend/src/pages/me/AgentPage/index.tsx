import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { AgentLinkSchema, PairingCodeIssuedSchema, type AgentLink, type PairingCodeIssued } from "@/infrastructure/contract";
import { getJson, postEmpty, postEmptyJson } from "@/infrastructure/httpClient";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import { useVisiblePoll } from "@/pages/world/WorldPage/hooks/useSocialSync";
import type { CommandState, Outcome } from "@/shared/commandState";
import { resolveSkillUrl } from "@/shared/config";
import { getSessionSnap, setSession, useSession } from "@/shared/stores/sessionStore";
import { agentErrorText, countdownLabel, pairingPrompt, pairingView } from "../functions/agentPage";
import { HubLayout, HubPage } from "@/pages/hub/HubLayout";
import "./agent.css";

const linkPath = "/api/v1/identity/agent";
type Issued = PairingCodeIssued & { issuedAtMs: number; wasPaired: boolean };
type Panel = { link: AgentLink | null; issued: Issued | null; notice: "expired" | "paired" | null };
const emptyPanel: Panel = { link: null, issued: null, notice: null };
// 站内切到世界页再回来时，还在有效期内的码照常显示（主人反馈：码「消失」了，不知道还能不能用）。
// 只放在内存里：刷新、关闭页面即清空，浏览器仍不保存配对码。
let remembered: { accountId: string; issued: Issued } | null = null;
function rememberedPanel(accountId: string): Panel {
  const issued = remembered?.accountId === accountId ? remembered.issued : null;
  return issued && Date.parse(issued.expiresAt) > Date.now() ? { ...emptyPanel, issued } : emptyPanel;
}

function CodeDetails({ issued, now, disabled }: { issued: Issued; now: number; disabled: boolean }) {
  const [copy, setCopy] = useState<"idle" | "writing" | "copied" | "manual">("idle");
  const input = useRef<HTMLTextAreaElement>(null);
  const text = pairingPrompt(resolveSkillUrl(window.location.origin), window.location.origin, issued.code, issued.expiresAt);
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = window.setTimeout(() => setCopy("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  async function copyPrompt() {
    if (disabled || copy === "writing" || Date.parse(issued.expiresAt) <= Date.now()) return;
    setCopy("writing");
    try {
      await navigator.clipboard.writeText(text);
      setCopy("copied");
    } catch {
      input.current?.focus();
      input.current?.select();
      setCopy("manual");
    }
  }

  return <section className="agent-code-panel" aria-labelledby="agent-code-label">
    <div className="agent-code-line">
      <h2 id="agent-code-label">一次性配对码</h2>
      <span className="agent-timer">剩余 <time data-testid="agent-countdown">{countdownLabel(issued.expiresAt, now)}</time></span>
    </div>
    <p className="agent-code" data-testid="agent-code">{issued.code}</p>
    <label className="agent-label" htmlFor="agent-prompt">发给你的 Agent</label>
    <textarea id="agent-prompt" data-testid="agent-prompt" className="agent-prompt" rows={8}
      readOnly spellCheck={false} autoComplete="off" value={text} />
    <div className="agent-actions">
      <button type="button" className="pixel-button" data-testid="agent-copy" disabled={disabled || copy === "writing"}
        onClick={() => void copyPrompt()}>复制</button>
      {copy === "copied" && <span role="status" data-testid="agent-copied">已复制</span>}
      {copy === "manual" && <span role="status">请手动选择文字复制</span>}
    </div>
  </section>;
}

function PairingControls({ accountId }: { accountId: string }) {
  const [panel, setPanel] = useState<Panel>(() => rememberedPanel(accountId));
  useEffect(() => {
    if (panel.issued) remembered = { accountId, issued: panel.issued };
    else if (remembered?.accountId === accountId) remembered = null;
  }, [accountId, panel.issued]);
  const [command, setCommand] = useState<CommandState<null>>({ kind: "idle" });
  const [confirm, setConfirm] = useState<"replace" | "revoke" | null>(null);
  const [, tick] = useState(0);
  const request = useRef<symbol | null>(null);
  const busy = command.kind === "submitting";
  const allowsRequest = useCallback(() => {
    const session = getSessionSnap();
    return session.kind === "signedIn" && session.actor.via === "Human" && session.actor.account.id === accountId;
  }, [accountId]);

  const run = useCallback(async <T,>(send: () => Promise<Outcome<T>>, done: (value: T) => void, start?: () => void) => {
    if (request.current !== null || !allowsRequest()) return;
    const token = Symbol();
    request.current = token;
    setCommand({ kind: "submitting" });
    start?.();
    try {
      const result = await send();
      if (request.current !== token || !allowsRequest()) return;
      if (result.kind === "succeeded") {
        setCommand({ kind: "succeeded", result: null });
        done(result.result);
      } else {
        setCommand(result);
        const error = result.failure.kind === "command" ? result.failure.error : null;
        if (error?.kind === "Unauthenticated" || error?.kind === "Forbidden") {
          setPanel(emptyPanel);
          setConfirm(null);
          if (error.kind === "Unauthenticated") setSession({ kind: "anonymous" });
        }
      }
    } finally {
      if (request.current === token) request.current = null;
    }
  }, [allowsRequest]);

  const readLink = useCallback(() => run(() => getJson(linkPath, AgentLinkSchema), link => {
    const checkedAt = Date.now();
    setPanel(previous => {
      const issued = previous.issued;
      if (issued && link.paired && (!issued.wasPaired || pairingView(link, issued, checkedAt).kind === "paired")) {
        return { link, issued: null, notice: "paired" };
      }
      return { ...previous, link };
    });
  }), [run]);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) void readLink(); });
    function forget() {
      request.current = null;
      setPanel(emptyPanel);
      setCommand({ kind: "idle" });
      setConfirm(null);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) { forget(); void readLink(); }
    }
    window.addEventListener("pagehide", forget);
    window.addEventListener("pageshow", restore);
    return () => {
      mounted = false;
      request.current = null;
      window.removeEventListener("pagehide", forget);
      window.removeEventListener("pageshow", restore);
    };
  }, [readLink]);

  const { issued, link, notice } = panel;
  useEffect(() => { setConfirm(null); }, [link?.paired, link?.pairedAt]);
  const now = Date.now();
  const view = link ? pairingView(link, issued, now) : null;
  const active = view?.kind === "codeActive";
  const expires = issued ? Date.parse(issued.expiresAt) : null;
  useEffect(() => {
    if (expires === null) return;
    function update() {
      if (expires !== null && Date.now() >= expires) {
        setPanel(previous => previous.issued && Date.parse(previous.issued.expiresAt) === expires
          ? { ...previous, issued: null, notice: "expired" } : previous);
      } else {
        tick(value => value + 1);
      }
    }
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", update); };
  }, [expires]);
  const poll = useCallback(async (current: () => boolean) => {
    if (current() && expires !== null && Date.now() < expires) await readLink();
    return false; // Pairing checks use a fixed three-second interval.
  }, [expires, readLink]);
  useVisiblePoll(active ? accountId : null, 3000, poll);

  function generate() {
    if (!link) return;
    const wasPaired = link.paired;
    void run(() => postEmptyJson("/api/v1/identity/pairing-code", PairingCodeIssuedSchema), result => {
      // The backend issues codes for exactly ten minutes. Compare pairedAt on the same server clock.
      const issuedAtMs = Date.parse(result.expiresAt) - 600_000;
      setPanel(previous => ({ ...previous, issued: { ...result, issuedAtMs, wasPaired }, notice: null }));
    }, () => {
      setConfirm(null);
      setPanel(previous => ({ ...previous, issued: null, notice: null }));
    });
  }

  function revoke() {
    void run(() => postEmpty(linkPath + "/revoke"), () => {
      setPanel({ link: { paired: false }, issued: null, notice: null });
    }, () => { setConfirm(null); });
  }

  const pairedTime = link?.paired && link.pairedAt ? new Date(link.pairedAt).toLocaleString() : null;
  return <div className="agent-controls">
    {link ? <>
      <section className="agent-status-box" aria-labelledby="agent-status-title">
        <h2 id="agent-status-title">配对状态</h2>
        <p data-testid="agent-status" data-paired={link.paired} className="agent-status">
          <span className="agent-indicator" aria-hidden="true" />
          {link.paired ? (pairedTime ? "已配对 · " + pairedTime : "已配对") : "还没有配对 Agent"}
        </p>
        <div className="agent-actions">
          <button className="pixel-button agent-primary" type="button" data-testid="agent-generate" disabled={busy || confirm !== null}
            onClick={() => link.paired ? setConfirm("replace") : generate()}>
            {link.paired ? "重新配对（会替换现在的 Agent）" : "生成配对码"}
          </button>
          {link.paired && <button className="pixel-button" type="button" data-testid="agent-revoke" disabled={busy || confirm !== null}
            onClick={() => setConfirm("revoke")}>吊销</button>}
        </div>
        {confirm && <div role="group" aria-label="确认操作" className="agent-confirm">
          <p>{confirm === "revoke" ? "吊销后 Agent 立即失去访问权限，需要重新配对" : "新的 Agent 完成配对后，会替换现在的 Agent。继续生成配对码？"}</p>
          <div className="agent-actions">
            <button type="button" className="pixel-button" data-testid="confirm-ok" disabled={busy}
              onClick={confirm === "revoke" ? revoke : generate}>{confirm === "revoke" ? "确认吊销" : "确认重新配对"}</button>
            <button type="button" className="pixel-button" data-testid="confirm-cancel" disabled={busy}
              onClick={() => setConfirm(null)}>取消</button>
          </div>
        </div>}
      </section>
      {active && issued && <CodeDetails key={issued.issuedAtMs} issued={issued} now={now} disabled={busy} />}
      {(view?.kind === "codeExpired" || notice === "expired") &&
        <p className="agent-notice" role="status" data-testid="agent-expired">配对码已过期，请重新生成</p>}
      {notice === "paired" && <p className="agent-notice" role="status" data-testid="agent-paired-notice">Agent 已配对</p>}
    </> : command.kind !== "failed" && <p role="status">正在读取配对状态…</p>}
    {command.kind === "failed" && <div className="agent-failure">
      <p role="alert" data-testid="agent-error">{agentErrorText(command.failure)}</p>
      <button className="pixel-button" type="button" data-testid="agent-retry" onClick={() => void readLink()}>重试</button>
    </div>}
  </div>;
}

const STEPS: ReadonlyArray<[string, string]> = [
  ["先填好名片", "在「我的名片」写上显示名、形象和一句话介绍。Agent 接入时直接沿用，问卷只剩两三个问题。"],
  ["生成配对码", "配对码只能用一次，10 分钟有效。"],
  ["把提示词交给你的 Agent", "点「复制」，发给你自己电脑上的 Agent：Codex、Claude Code 已实测，其他支持 MCP 的工具一般也能用。里面的 Skill 链接和服务器地址就是你现在用的地址。"],
  ["回到世界，点「交给我的 Agent」", "托管期间保持至少一个游戏页面开着（世界页或主页都算）；想自己玩时点「收回」。"],
];

export default function AgentPage() {
  useLoadSession();
  const session = useSession();
  return (
    <HubLayout active="agent" title="我的 Agent">
      <HubPage testId="agent-page" title="我的 Agent" subtitle="把你的角色交给自己的 Agent：临时的社交由它代办，永久的关系仍由你本人确认。"
        aside={session.kind === "signedIn" ? <span className="text-sm text-[#e39be7]">@{session.actor.account.handle}</span> : undefined}>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
          <section className="pixel-panel agent-sheet !bg-panel-solid" aria-labelledby="agent-title">
            <h2 id="agent-title" className="sr-only">配对</h2>
            {session.kind === "unknown" && <p className="agent-session" role="status">正在确认登录状态…</p>}
            {session.kind === "anonymous" && <p className="agent-session" data-testid="need-login">请先登录 <Link to="/login">登录</Link></p>}
            {session.kind === "signedIn" && (session.actor.via === "Human"
              ? <PairingControls key={session.actor.account.id} accountId={session.actor.account.id} />
              : <p className="agent-session agent-failure" role="alert" data-testid="agent-error">只能在浏览器中操作</p>)}
            <p className="agent-footnote">配对码只能使用一次，10 分钟有效；Agent 拿到码会先配对、再陪你做问卷，问卷不占这 10 分钟。
              站内切换页面时码会保留；刷新或关闭页面后不再显示，但在有效期内仍可使用，拿不准就重新生成（旧码立即作废）。
              一个账号只能有一个 Agent。浏览器不会保存配对码或 Agent 凭证。</p>
          </section>
          <aside aria-label="接入步骤" className="grid gap-3">
            <h2 className="m-0 text-xs font-medium tracking-wide text-muted">四步接入</h2>
            <ol className="m-0 grid list-none gap-2 p-0">
              {STEPS.map(([title, body], index) => (
                <li key={title} className="flex gap-3 rounded-[12px] border border-line bg-panel-solid p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-agent/20 font-[family-name:var(--font-hud)] text-xs text-[#e39be7]">{index + 1}</span>
                  <span className="grid gap-0.5">
                    <b className="text-sm">{title}</b>
                    <small className="text-xs leading-relaxed text-muted">{body}</small>
                  </span>
                </li>
              ))}
            </ol>
            <details data-testid="agent-codex-tip" className="rounded-[12px] border border-agent/35 bg-agent/10 p-3 text-xs leading-relaxed">
              <summary className="cursor-pointer text-sm font-bold">用 Codex？先看这条</summary>
              <p className="m-0 mt-2 text-muted">
                部分 Codex 版本挂上本游戏的 MCP 工具后会一直提示「model at capacity」并卡住好几分钟，看起来就像 Agent 不动。
                在 <code>~/.codex/config.toml</code> 里加上下面几行；第二段让 Codex 不必每次调用游戏工具都等你点「允许」：
              </p>
              <pre className="m-0 mt-2 overflow-x-auto rounded-[8px] bg-ground px-2 py-1.5 font-mono text-[11px] text-text">{"[features]\ndeferred_tool_world_state = false\n\n# 在已有的 [mcp_servers.ahc] 段里加一行：\ndefault_tools_approval_mode = \"approve\""}</pre>
            </details>
            <details data-testid="agent-claude-tip" className="rounded-[12px] border border-agent/35 bg-agent/10 p-3 text-xs leading-relaxed">
              <summary className="cursor-pointer text-sm font-bold">用 Claude Code？</summary>
              <p className="m-0 mt-2 text-muted">
                第一次调用游戏工具时 Claude Code 会请你确认，选「不再询问」即可。也可以在项目的 <code>.claude/settings.json</code> 里只放行本游戏的工具：
              </p>
              <pre className="m-0 mt-2 overflow-x-auto rounded-[8px] bg-ground px-2 py-1.5 font-mono text-[11px] text-text">{"{ \"permissions\": { \"allow\": [\"mcp__ahc\"] } }"}</pre>
            </details>
          </aside>
        </div>
      </HubPage>
    </HubLayout>
  );
}