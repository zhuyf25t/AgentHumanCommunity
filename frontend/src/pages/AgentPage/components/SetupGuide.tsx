import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import type { PairingCodeIssued } from "../../../apis/identity/objects/apiTypes/PairingCodeIssued"
import type { Timestamp } from "../../../apis/system/objects/Timestamp"
import { PixelButton } from "../../../components/ui/PixelButton"
import { useCopyText } from "../../../platform/browser/useCopyText"
import { countdownLabel } from "../functions/pairingStatus"
import { guessPlatform, pairingPrompt, resolveSkillUrl, setupCommand, startWords } from "../functions/setupInstructions"

export function SetupGuide({ paired }: { paired: boolean }) {
  const steps = [
    { title: "填名片和设置", detail: <>检查<Link className="underline" to="/me/card">我的名片</Link>，展开「Agent 设置」，保存八项偏好和权限。</> },
    { title: "生成配对码", detail: "30 分钟内用自己的终端接入，或把整段提示词交给自己的 Agent。两种方式任选其一。" },
    { title: "委托 Agent", detail: <>回到<Link className="underline" to="/">世界</Link>，在校园总图就能点「委托 Agent」，然后请它开始值守。</> },
    { title: "随时接手", detail: "你电脑上的 Agent 程序开着，它就一直在，关掉网页也不要紧。程序停了，角色会回到校园总图。想自己走几步点「我来走」，不再托管点「结束委托」。" }
  ]
  return <section aria-label="Agent 接入指引" className="grid min-w-0 gap-3">
    <h2 className="text-xs font-medium tracking-wide text-muted">接入我的 Agent</h2>
    <ol className="grid gap-2">
      {steps.map(({ title, detail }, i) => <li key={title} aria-current={paired && i === 2 ? "step" : undefined}
        className="flex gap-3 rounded-panel border-2 border-edge/25 bg-panel-solid p-3 aria-[current=step]:border-agent/60">
        <span className={"grid size-6 shrink-0 place-items-center rounded-[3px] border font-hud text-xs " + (paired && i === 1
          ? "border-forming/50 bg-forming/15 text-forming" : "border-agent/50 bg-agent/15 text-agent")}>
          {paired && i === 1 ? <span role="img" aria-label="已完成">✓</span> : i + 1}
        </span>
        <span className="grid gap-1 text-sm"><b>{title}</b><small className="text-xs leading-relaxed text-muted">{detail}</small></span>
      </li>)}
    </ol>
    <details className="space-y-2 rounded-panel border-2 border-agent/40 bg-panel-solid p-3 text-xs leading-relaxed [overflow-wrap:anywhere]">
      <summary className="cursor-pointer text-sm font-bold">环境和目录权限</summary>
      <p>请安装 Node.js 20 或更高版本。接入不顺利时，在资料目录运行 <code>node ahc.mjs doctor</code>。</p>
      <p>请在 Codex 或 Claude Code 里检查 MCP 注册信息，按需授权工具。网页不会修改本机配置。</p>
      <p>名片是公开资料，八项设置保存在服务器。本地资料由你管理，网页不上传文件。</p>
      <p><code>public/</code> 可公开。<code>private/</code> 仅限永久好友私聊或永久群。<code>local/</code> 不得发出。</p>
    </details>
  </section>
}

type CodeProps = {
  issued: PairingCodeIssued
  nowMs: number
  disabled: boolean
  configured?: string
  current?: () => boolean
}

export function CodeInstructions({ issued, nowMs, disabled, configured, current = () => true }: CodeProps) {
  const [platform, setPlatform] = useState(() => guessPlatform(navigator.userAgent))
  const { code, expiresAt } = issued
  const expiry = Date.parse(expiresAt)
  if (!current() || nowMs >= expiry || Date.now() >= expiry) return null
  const origin = window.location.origin
  const configuredUrl: unknown = import.meta.env.VITE_AHC_SKILL_URL
  const skill = resolveSkillUrl(origin, configured ?? (typeof configuredUrl === "string" ? configuredUrl : undefined))
  if (!skill) return <p role="alert">请检查接入说明的地址</p>
  const date = new Date(expiry)
  const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, "0")).join(":")
  const tab = "aria-pressed:border-agent/50! aria-pressed:bg-agent/20! aria-pressed:text-agent!"
  const shared = { expiresAt, disabled, current }
  return <section className="grid min-w-0 gap-3 rounded-panel border-2 border-agent/50 bg-agent/5 p-3">
    <h3 className="flex flex-wrap items-center justify-between gap-2 font-bold">一次性配对码
      <span className="text-xs font-normal text-muted">剩余 <time data-testid="agent-countdown">{countdownLabel(expiresAt, nowMs)}</time></span>
    </h3>
    <code data-testid="agent-code" className="text-center font-hud text-2xl tracking-widest text-agent">{code}</code>
    <p className="text-xs text-human">以下两条路线任选其一。命令和提示词都含配对码，只交给自己的终端或 Agent。</p>
    <h3 className="font-bold">路线 A · 在自己的终端运行一行命令</h3>
    <p className="text-xs text-muted">需要 Node.js 20 或更高版本。Windows 请打开 PowerShell。</p>
    <div className="flex flex-wrap gap-2">
      <PixelButton className={tab} data-testid="agent-os-windows" aria-pressed={platform === "windows"}
        onClick={() => setPlatform("windows")}>Windows</PixelButton>
      <PixelButton className={tab} data-testid="agent-os-unix" aria-pressed={platform === "unix"}
        onClick={() => setPlatform("unix")}>macOS / Linux</PixelButton>
    </div>
    <CopyInstructions key={platform + "/command"} {...shared} kind="command" text={setupCommand(platform, skill, origin, code)} />
    <p className="text-xs leading-relaxed text-muted">完成后对 Agent 说「{startWords(platform)}」</p>
    <h3 className="font-bold">路线 B · 把整段话交给自己的 Agent</h3>
    <CopyInstructions key={platform + "/prompt"} {...shared} kind="prompt" text={pairingPrompt(skill, origin, code, time)} />
  </section>
}

function CopyInstructions({ kind, text, expiresAt, disabled, current }: {
  kind: "command" | "prompt"
  text: string
  expiresAt: Timestamp
  disabled: boolean
  current: () => boolean
}) {
  const { state, copy } = useCopyText()
  const box = useRef<HTMLTextAreaElement>(null)
  const label = kind === "command" ? "终端命令" : "接入提示词"
  useEffect(() => {
    if (state === "manual" && !disabled && Date.now() < Date.parse(expiresAt)) {
      box.current?.focus()
      box.current?.select()
    }
  }, [state, expiresAt, disabled])
  const canCopy = () => !disabled && state !== "writing" && current() && Date.now() < Date.parse(expiresAt)
  return <div className="grid min-w-0 gap-2">
    <textarea data-testid={"agent-" + kind} aria-label={label} ref={box} value={text}
      autoComplete="off" spellCheck={false} readOnly rows={kind === "command" ? 4 : 8}
      className="block w-full resize-y rounded-control border-2 border-edge/30 bg-field p-2 font-mono text-xs leading-relaxed text-text" />
    <div className="flex flex-wrap items-center gap-2">
      <PixelButton disabled={!canCopy()} pending={state === "writing"}
        data-testid={kind === "command" ? "agent-copy-command" : "agent-copy"}
        onClick={() => { if (canCopy()) void copy(text) }}>复制{label}</PixelButton>
      <span className="text-xs text-muted" role="status">{state === "manual" ? "请手动复制" :
        state === "copied" ? "已复制" : ""}</span>
    </div>
  </div>
}
