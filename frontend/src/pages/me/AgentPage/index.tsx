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
import { guessPlatform, setupCommand, startWords, type Platform } from "../functions/agentSettings";
import { AgentSettingsPanel } from "./AgentSettingsPanel";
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

function useCopy() {
  const [state, setState] = useState<"idle" | "writing" | "copied" | "manual">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);
  async function copy(text: string, field: HTMLTextAreaElement | null) {
    setState("writing");
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      field?.focus();
      field?.select();
      setState("manual");
    }
  }
  return [state, copy] as const;
}

function CopyStatus({ state, testId }: { state: ReturnType<typeof useCopy>[0]; testId: string }) {
  if (state === "copied") return <span role="status" data-testid={testId}>已复制</span>;
  if (state === "manual") return <span role="status">请手动选择文字复制</span>;
  return null;
}

function CodeDetails({ issued, now, disabled }: { issued: Issued; now: number; disabled: boolean }) {
  const [copy, copyPrompt] = useCopy();
  const [copyCmd, copyCommand] = useCopy();
  const [platform, setPlatform] = useState<Platform>(() => guessPlatform(navigator.userAgent));
  const input = useRef<HTMLTextAreaElement>(null);
  const commandField = useRef<HTMLTextAreaElement>(null);
  const skillUrl = resolveSkillUrl(window.location.origin);
  const text = pairingPrompt(skillUrl, window.location.origin, issued.code, issued.expiresAt);
  const command = setupCommand(platform, skillUrl, window.location.origin, issued.code);
  const usable = () => !disabled && Date.parse(issued.expiresAt) > Date.now();

  return <section className="agent-code-panel" aria-labelledby="agent-code-label">
    <div className="agent-code-line">
      <h2 id="agent-code-label">一次性配对码</h2>
      <span className="agent-timer">剩余 <time data-testid="agent-countdown">{countdownLabel(issued.expiresAt, now)}</time></span>
    </div>
    <p className="agent-code" data-testid="agent-code">{issued.code}</p>

    <h3 className="agent-route-title">路线 A（推荐）：在你自己的终端粘贴一行命令</h3>
    <div className="agent-tabs" role="tablist" aria-label="你的系统">
      <button type="button" role="tab" aria-selected={platform === "windows"} data-testid="agent-os-windows"
        onClick={() => setPlatform("windows")}>Windows（PowerShell）</button>
      <button type="button" role="tab" aria-selected={platform === "unix"} data-testid="agent-os-unix"
        onClick={() => setPlatform("unix")}>macOS / Linux（终端）</button>
    </div>
    <textarea ref={commandField} data-testid="agent-command" className="agent-prompt agent-command" rows={4}
      readOnly spellCheck={false} autoComplete="off" value={command} aria-label="接入命令" />
    <div className="agent-actions">
      <button type="button" className="pixel-button agent-primary" data-testid="agent-copy-command" disabled={disabled || copyCmd === "writing"}
        onClick={() => { if (usable()) void copyCommand(command, commandField.current); }}>复制命令</button>
      <CopyStatus state={copyCmd} testId="agent-command-copied" />
    </div>
    <p className="agent-settings-note">
      需要先装好 <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a>（20 以上）。命令会自己处理梯子代理、配对、读取上面的问卷、
      给 Codex / Claude Code 注册工具。跑完后对你的 Agent 说：<q>{startWords(platform)}</q>
    </p>

    <h3 className="agent-route-title">路线 B：把整段话交给 Agent，让它自己做</h3>
    <textarea id="agent-prompt" ref={input} data-testid="agent-prompt" className="agent-prompt" rows={8}
      readOnly spellCheck={false} autoComplete="off" value={text} aria-label="发给你的 Agent" />
    <div className="agent-actions">
      <button type="button" className="pixel-button" data-testid="agent-copy" disabled={disabled || copy === "writing"}
        onClick={() => { if (usable()) void copyPrompt(text, input.current); }}>复制</button>
      <CopyStatus state={copy} testId="agent-copied" />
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
      // The backend issues codes for exactly thirty minutes (M6.1). Compare pairedAt on the same server clock.
      const issuedAtMs = Date.parse(result.expiresAt) - 1_800_000;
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
        <h2 id="agent-status-title">第二步 · 配对</h2>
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
  ["填名片和问卷", "「我的名片」写上显示名、形象和一句话介绍；左边保存 Agent 权利（快速档一键用推荐项）。Agent 接入时直接读取，不再逐题问你。"],
  ["生成配对码", "配对码只能用一次，30 分钟有效。"],
  ["复制一行命令到终端", "推荐路线 A：命令在你自己的终端运行，不受 Agent 沙箱「禁止联网」的影响，梯子也能自动识别。也可以走路线 B，把整段话交给 Agent。"],
  ["回到世界，点「交给 Agent」", "然后对 Agent 说「开始值守」。托管期间保持至少一个游戏页面开着（世界页或主页都算）；想自己玩时点「切回人类」。"],
  ["（可选）让 Agent 了解你", "刚接入的 Agent 只认识你的名片。在资料文件夹（默认 ~/.ahc）的 public/关于我.md 里写几行：怎么称呼你、兴趣、想认识什么人、希望它怎么说话。只对熟人说的写 private/，绝不能说的写 local/。文件里有示例，写完不用重启。"],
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
              ? <div className="agent-controls">
                  <AgentSettingsPanel key={"s" + session.actor.account.id} />
                  <PairingControls key={session.actor.account.id} accountId={session.actor.account.id} />
                </div>
              : <p className="agent-session agent-failure" role="alert" data-testid="agent-error">只能在浏览器中操作</p>)}
            <p className="agent-footnote">配对码只能使用一次，30 分钟有效。
              站内切换页面时码会保留；刷新或关闭页面后不再显示，但在有效期内仍可使用，拿不准就重新生成（旧码立即作废）。
              一个账号只能有一个 Agent。浏览器不会保存配对码或 Agent 凭证。接入卡住时，在终端运行
              <code> node ahc.mjs doctor </code>（在资料文件夹里）看诊断。</p>
          </section>
          <aside aria-label="接入步骤" className="grid gap-3">
            <h2 className="m-0 text-xs font-medium tracking-wide text-muted">接入步骤</h2>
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