// M6.2：Agent 提交的名片修改建议。主人看改前改后的对照，一键同意或拒绝；同意后才真正写进名片。
import { useEffect, useState } from "react";
import { CardProposalListSchema, type CardFace, type CardProposal } from "@/infrastructure/contract";
import { getJson, sendJsonNoContent } from "@/infrastructure/httpClient";
import type { CommandState } from "@/shared/commandState";
import { spriteLabels } from "../functions/cardForm";

type Row = { label: string; before: string; after: string };

const show = (value: string | undefined) => value?.trim() ? value : "（空）";

/** 只列出改动过的字段。 */
export function proposalDiff(current: CardFace, next: CardFace): Row[] {
  const rows: Row[] = [
    { label: "显示名", before: current.displayName, after: next.displayName },
    { label: "形象", before: spriteLabels[current.sprite], after: spriteLabels[next.sprite] },
    { label: "简介", before: current.bio, after: next.bio },
    { label: "标签", before: current.tags.join("、"), after: next.tags.join("、") },
    { label: "称号", before: current.title ?? "", after: next.title ?? "" },
    { label: "学院", before: current.college ?? "", after: next.college ?? "" },
    { label: "年级", before: current.grade ?? "", after: next.grade ?? "" },
    { label: "自我介绍", before: current.about ?? "", after: next.about ?? "" },
  ];
  return rows.filter(row => row.before !== row.after).map(row => ({ ...row, before: show(row.before), after: show(row.after) }));
}

export function CardProposals({ current, onApplied }: { current: CardFace; onApplied: () => void }) {
  const [list, setList] = useState<CardProposal[]>([]);
  const [action, setAction] = useState<CommandState<null>>({ kind: "idle" });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void getJson("/api/v1/agent/proposals", CardProposalListSchema).then(result => {
      if (live && result.kind === "succeeded") setList(result.result);
    });
    return () => { live = false; };
  }, [reload]);

  async function decide(id: string, accept: boolean) {
    setAction({ kind: "submitting" });
    const result = await sendJsonNoContent("/api/v1/agent/proposals/decide", { id, accept });
    setAction(result);
    if (result.kind === "succeeded") {
      setReload(n => n + 1);
      if (accept) onApplied();
    }
  }

  if (list.length === 0) return null;
  return (
    <section data-testid="card-proposals" aria-label="Agent 的名片修改建议" className="pixel-panel mb-5 grid gap-3 !border-agent/40 !bg-agent/10 p-4">
      {list.map(proposal => {
        const rows = proposalDiff(current, proposal.card);
        return (
          <article key={proposal.id} data-testid="card-proposal" className="grid gap-2">
            <h2 className="m-0 text-sm font-bold">你的 Agent 建议这样改名片</h2>
            <p className="m-0 text-sm text-muted">理由：{proposal.note}</p>
            {rows.length === 0
              ? <p className="m-0 text-xs text-muted">和现在的名片一样，没有改动。</p>
              : <table className="w-full border-collapse text-xs">
                  <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">项目</th><th className="py-1 pr-2 font-normal">现在</th><th className="py-1 font-normal">改成</th></tr></thead>
                  <tbody>
                    {rows.map(row => (
                      <tr key={row.label} className="border-t border-line align-top">
                        <td className="py-1 pr-2 text-muted">{row.label}</td>
                        <td className="py-1 pr-2 [overflow-wrap:anywhere]">{row.before}</td>
                        <td className="py-1 font-bold [overflow-wrap:anywhere]">{row.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" data-testid="proposal-accept" className="pixel-button !bg-human !font-bold !text-[#1d1206]"
                disabled={action.kind === "submitting"} onClick={() => void decide(proposal.id, true)}>同意并更新名片</button>
              <button type="button" data-testid="proposal-reject" className="pixel-button"
                disabled={action.kind === "submitting"} onClick={() => void decide(proposal.id, false)}>不用了</button>
              {action.kind === "failed" && <span role="alert" className="text-xs text-danger">没有处理成功，请稍后再试</span>}
            </div>
          </article>
        );
      })}
    </section>
  );
}
