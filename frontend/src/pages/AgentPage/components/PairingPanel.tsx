import { useEffect, useState } from "react"
import { Link } from "react-router"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import { PixelButton, pixelPrimaryClass } from "../../../components/ui/PixelButton"
import { describeFailure } from "../../../platform/http/describeFailure"
import { pairingStatus } from "../functions/pairingStatus"
import { usePairing } from "../hooks/usePairing"
import { getPairingCode, pairingGeneration } from "../pairingCodeStore"
import { CodeInstructions } from "./SetupGuide"

type Props = {
  accountId: AccountId
  settingsOpen: boolean
  onToggleSettings: () => void
  onPairedChange?: (paired: boolean) => void
}

export function PairingPanel({ accountId, settingsOpen, onToggleSettings, onPairedChange }: Props) {
  const { link, ticket, nowMs, action, pairedNotice, retry, issue, revoke } = usePairing(accountId)
  const [confirm, setConfirm] = useState<"replace" | "revoke" | null>(null)
  const busy = action.kind === "submitting"
  const binding = link.kind === "ready" ? link.data : null
  const status = binding && pairingStatus(binding, ticket, nowMs)
  const paired = binding?.paired ?? false
  useEffect(() => { setConfirm(null) }, [binding?.paired, binding?.pairedAt])
  useEffect(() => { onPairedChange?.(paired) }, [paired, onPairedChange])

  return <section aria-label="管理配对"
    className="grid min-w-0 gap-4 rounded-panel border-2 border-edge/70 bg-panel-solid p-4 text-sm shadow-pixel sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-bold">{paired ? "Agent 已接入" : "配对我的 Agent"}</h2>
      <PixelButton type="button" aria-expanded={settingsOpen} onClick={onToggleSettings}
        className="aria-expanded:bg-agent/20! aria-expanded:text-agent!">Agent 设置</PixelButton>
    </header>
    {binding && <>
      <p data-testid="agent-status" data-paired={binding.paired} className="flex items-center gap-2">
        <span aria-hidden="true" className={"size-2 shrink-0 " + (binding.paired ? "bg-forming" : "bg-muted")} />
        {binding.paired ? "已配对 · " + new Date(binding.pairedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "还没有配对 Agent"}
      </p>
      {binding.paired && <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border-2 border-agent/40 bg-agent/5 p-3">
        <p className="min-w-0 flex-1 basis-56 leading-relaxed">到世界里点「委托 Agent」，它就替你走动、聊天。想自己走时，随时接回来。</p>
        <Link to="/" data-testid="agent-go-delegate" className={pixelPrimaryClass + " min-h-10! shrink-0"}>去世界里委托</Link>
      </div>}
      <div className="flex flex-wrap gap-2">
        <PixelButton data-testid="agent-generate" disabled={busy || confirm !== null}
          className={binding.paired ? 'min-h-10!' : 'min-h-10! border-edge! bg-agent! px-4! font-bold text-on-human! shadow-key'}
          onClick={() => binding.paired ? setConfirm("replace") : void issue()}>
          {binding.paired ? "重新配对" : status === "active" ? "重新生成配对码" : "生成配对码"}
        </PixelButton>
        {binding.paired && <PixelButton data-testid="agent-revoke"
          className="min-h-10! text-danger!"
          disabled={busy || confirm !== null} onClick={() => setConfirm("revoke")}>吊销</PixelButton>}
      </div>
      {binding.paired && confirm && <div role="group" aria-label="确认操作"
        className="space-y-3 rounded-panel border-2 border-dashed border-human/50 bg-human/5 p-3">
        <p>{confirm === "revoke"
          ? "吊销后，当前 Agent 将立即失去权限。已签发的未用码在到期前仍可兑换。重新发码会作废旧码。"
          : "只有新 Agent 兑换配对码后，原绑定才会被替换。现在生成新码会作废旧码。"}</p>
        <div className="flex gap-2">
          <PixelButton disabled={busy} data-testid="confirm-ok" onClick={() => {
            setConfirm(null)
            if (confirm === "revoke") void revoke()
            else void issue()
          }}>{confirm === "revoke" ? "确认吊销" : "确认重新配对"}</PixelButton>
          <PixelButton disabled={busy} data-testid="confirm-cancel" onClick={() => setConfirm(null)}>取消</PixelButton>
        </div>
      </div>}
      {status === "active" && ticket?.kind === "issued" && ticket.owner === accountId &&
        <CodeInstructions key={pairingGeneration()} issued={ticket.issued} nowMs={nowMs} disabled={busy}
          current={() => getPairingCode(accountId) === ticket} />}
      {status === "expired" && <p data-testid="agent-expired" role="status">配对码已过期，请重新生成。</p>}
      {pairedNotice && binding.paired && <p className="text-forming" data-testid="agent-paired-notice" role="status">Agent 已配对</p>}
    </>}
    {link.kind === "failed" ? <div role="alert" className="flex flex-wrap items-center gap-2">
      配对状态读取失败，{describeFailure(link.failure)}
      <PixelButton disabled={busy} data-testid="agent-retry" onClick={retry}>重试读取状态</PixelButton>
    </div> : !binding && <p role="status">正在读取配对状态…</p>}
    {action.kind === "failed" && <p className="text-danger" role="alert" data-testid="agent-error">
      {describeFailure(action.failure)}。请核对绑定状态，系统不会自动重复操作。
    </p>}
    <p className="border-t border-line pt-3 text-xs leading-relaxed text-muted">
      一个账号只能绑定一个 Agent。{paired && confirm === null && status !== "active"
        ? "换电脑或换 Agent 时，再点「重新配对」。"
        : "配对码只能使用一次，30 分钟有效。站内切换页面时会保留，刷新或关闭页面后隐藏，未兑换的码在服务器上仍可使用。重新生成会立即作废旧码。"}
    </p>
  </section>
}
