import type { CardFace } from "../../../apis/profile/objects/CardFace"
import type { PlayerCard } from "../../../apis/profile/objects/PlayerCard"
import { CampusIdentitySchema } from "../../../apis/profile/objects/fields/CampusIdentity"
import type { Skin } from "../../../apis/profile/objects/skins/Skin"
import { PixelButton } from "../../../components/ui/PixelButton"
import { campusIdentityLabels } from "../../../features/profile/campus"
import { useCopyText } from "../../../platform/browser/useCopyText"
import { draftEdits } from "../functions/draftEdits"
import type { CardDraft } from "../objects/CardDraft"
import { CardPreview } from "./CardPreview"

type Props = {
  handle: PlayerCard["handle"]
  before: CardFace
  latest: CardFace
  draft: CardDraft
  skins: readonly Skin[]
  busy: boolean
  carryOver: () => void
  discard: () => void
}

// 编辑到一半，名片在别的窗口或经 Agent 建议更新了。先把自己的改动接到新名片上，再继续写。
export function CardConflict({ handle, before, latest, draft, skins, busy, carryOver, discard }: Props) {
  const { copy, state } = useCopyText()
  const edits = draftEdits(draft, before, latest)

  function show(field: keyof CardDraft, value: string) {
    if (!value) return "（空）"
    if (field === "skinId") return skins.find(skin => skin.id === value)?.name ?? value
    if (field !== "campusIdentity") return value
    const identity = CampusIdentitySchema.safeParse(value)
    return identity.success ? campusIdentityLabels[identity.data] : value
  }

  return <aside aria-label="名片已在别处更新" data-testid="card-conflict"
    className="grid min-w-0 gap-3 rounded-panel border-2 border-human/50 bg-panel-solid p-4 text-sm [overflow-wrap:anywhere]">
    <p role="alert"><b className="text-human">你编辑的时候，名片在别处更新了。</b>你写的都还在，接到新名片上就能继续改、再保存。</p>
    <dl className="grid gap-2">
      {edits.map(({ field, label, mine, theirs, clash }) => <div key={field} className="rounded-control bg-raise p-2.5">
        <dt className="text-xs text-muted">你改过的{label}</dt>
        <dd className="line-clamp-3 whitespace-pre-wrap">{show(field, mine)}</dd>
        {clash && <dd className="mt-1 line-clamp-3 text-xs whitespace-pre-wrap text-human">别处改成了：{show(field, theirs)}</dd>}
      </div>)}
    </dl>
    <div className="flex flex-wrap items-center gap-2">
      <PixelButton tone="primary" data-testid="card-carry-over" className="min-h-10!" disabled={busy} onClick={carryOver}>接到新名片上</PixelButton>
      <PixelButton className="min-h-10!" pending={state === "writing"}
        onClick={() => void copy(edits.map(({ field, label, mine }) => label + "：" + show(field, mine)).join("\n"))}>复制我写的</PixelButton>
      <PixelButton tone="quiet" className="min-h-10!" disabled={busy} onClick={() => {
        if (window.confirm("放弃这次的修改，使用新名片？")) discard()
      }}>放弃修改</PixelButton>
      <span role="status" className="text-xs text-muted">{state === "copied" ? "已复制" : state === "manual" ? "请从编辑区手动复制。" : ""}</span>
    </div>
    <details>
      <summary className="cursor-pointer text-xs text-muted">对照编辑前和最新的名片</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <section><h2 className="mb-1 font-bold">编辑前</h2><CardPreview handle={handle} face={before} /></section>
        <section><h2 className="mb-1 font-bold">最新名片</h2><CardPreview handle={handle} face={latest} /></section>
      </div>
    </details>
  </aside>
}
