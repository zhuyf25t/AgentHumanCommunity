import { useEffect, useState } from "react"
import type { CardProposal } from "../../../apis/agent/objects/owner/CardProposal"
import type { CardProposalId } from "../../../apis/agent/objects/owner/CardProposalId"
import type { CardFace } from "../../../apis/profile/objects/CardFace"
import { PixelButton } from "../../../components/ui/PixelButton"
import type { Resource } from "../../../platform/async/Resource"
import { describeFailure } from "../../../platform/http/describeFailure"
import { proposalDiff } from "../functions/proposalDiff"
import type { CardWrite } from "../objects/CardWrite"

type Props = {
  current: CardFace
  proposals: Resource<readonly CardProposal[]>
  dirty: boolean
  write: CardWrite
  retry: () => void
  decide: (id: CardProposalId, accept: boolean) => Promise<void>
}

export function CardProposals({ current, proposals, dirty, write, retry, decide }: Props) {
  const [confirmation, setConfirmation] = useState<{ proposal: CardProposal; face: CardFace } | null>(null)
  useEffect(() => { setConfirmation(null) }, [current, proposals, dirty, write])
  const busy = write.state.kind === "submitting"
  const items = proposals.kind === "ready" ? proposals.data : []
  const decision = write.kind === "decision" ? write : null
  const feedback = decision && decision.state.kind === "failed"
    ? <p className="text-danger" role="alert">处理建议时未能确认结果，{describeFailure(decision.state.failure)}。请核对最新名片和待办。</p>
    : decision?.state.kind === "succeeded"
      ? <p role="status" className="text-forming">{decision.accept ? "已采纳建议" : "已拒绝建议"}</p>
      : null
  if (!feedback && (proposals.kind === "empty" || (proposals.kind === "ready" && !items.length))) return null
  function send(proposal: CardProposal, accept: boolean) {
    setConfirmation(null)
    void decide(proposal.id, accept)
  }

  return <section className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere]" aria-label="Agent 名片建议">
    {!items.some(p => p.id === decision?.id) && feedback}
    {(proposals.kind === "idle" || proposals.kind === "loading") && <p role="status">正在读取名片建议…</p>}
    {proposals.kind === "failed" && <div className="flex flex-wrap items-center gap-3" role="alert">
      读取名片建议失败，{describeFailure(proposals.failure)}
      <PixelButton onClick={retry} disabled={busy}>重试读取建议</PixelButton>
    </div>}
    {items.map(proposal => {
      const diff = proposalDiff(current, proposal.patch)
      const conflict = diff.some(row => row.conflict)
      const confirming = dirty && confirmation?.proposal === proposal && confirmation.face === current
      return <article key={proposal.id}
        className="grid min-w-0 gap-3 rounded-panel border border-agent/30 bg-agent/5 p-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-[#e39be7]">Agent 建议修改名片</h2>
          <time className="text-xs text-muted" dateTime={proposal.createdAt}>{new Date(proposal.createdAt).toLocaleString()}</time>
        </header>
        <p className="whitespace-pre-wrap">{proposal.note}</p>
        {diff.map(row => <div key={row.field} className="rounded-xl bg-panel-solid p-3">
          <h3 className={row.conflict ? "font-bold text-danger" : "font-bold"}>
            {row.label}{row.conflict && " · 正式名片已变化，请核对后自行编辑"}
          </h3>
          <dl className="mt-1 grid gap-2 whitespace-pre-wrap text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted">原值</dt><dd>{row.before}</dd></div>
            <div><dt className="text-xs text-muted">当前</dt><dd>{row.current}</dd></div>
            <div><dt className="text-xs text-muted">建议</dt><dd>{row.after}</dd></div>
          </dl>
        </div>)}
        {confirming ? <div role="group" aria-label="确认采纳建议" className="flex flex-wrap items-center gap-2">
          <p className="w-full text-human">同意将丢弃尚未保存的草稿，仅发布上面列出的改动。确认继续吗？</p>
          <PixelButton disabled={busy || conflict} onClick={() => send(proposal, true)}>确认同意</PixelButton>
          <PixelButton disabled={busy} onClick={() => setConfirmation(null)}>取消</PixelButton>
        </div> : <div className="flex gap-2">
          <PixelButton disabled={busy || conflict} onClick={() => dirty
            ? setConfirmation({ proposal, face: current }) : send(proposal, true)}>同意</PixelButton>
          <PixelButton disabled={busy} onClick={() => send(proposal, false)}>拒绝</PixelButton>
        </div>}
        {decision?.id === proposal.id && feedback}
      </article>
    })}
  </section>
}
