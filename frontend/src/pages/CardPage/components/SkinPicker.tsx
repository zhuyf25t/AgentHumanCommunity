import { useState } from "react"
import type { Skin } from "../../../apis/profile/objects/skins/Skin"
import type { SkinId } from "../../../apis/profile/objects/skins/SkinId"
import { PixelButton } from "../../../components/ui/PixelButton"
import { SpriteFace } from "../../../features/profile/components/SpriteFace"
import type { Resource } from "../../../platform/async/Resource"
import { describeFailure } from "../../../platform/http/describeFailure"

type Props = {
  original: SkinId
  selected: SkinId
  options: Resource<readonly Skin[]>
  disabled: boolean
  refresh: () => void
  select: (skinId: SkinId) => void
}

// 形象是名片的主角：左侧大图对比“现在 → 待换”，右侧按系列平铺可选形象。
export function SkinPicker({ original, selected, options, disabled, refresh, select }: Props) {
  const changed = selected !== original
  const choices = options.kind === "ready" ? options.data : []
  const series = new Map<string, Skin[]>()
  for (const skin of choices) {
    const group = series.get(skin.series)
    if (group) group.push(skin)
    else series.set(skin.series, [skin])
  }
  const names = Array.from(series.keys())
  const selectedSeries = choices.find(s => s.id === selected)?.series
  const [tab, setTab] = useState<string | null>(null)
  const current = tab && series.has(tab) ? tab : selectedSeries ?? names[0] ?? null
  const nameOf = (id: SkinId) => choices.find(s => s.id === id)?.name ?? id

  return <div className="grid min-w-0 gap-3 sm:grid-cols-[132px_minmax(0,1fr)]">
    <div className="grid content-start justify-items-center gap-1.5 rounded-control border-2 border-edge bg-[#efe9d6] p-2 text-center text-xs shadow-pixel max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3">
      <SpriteFace skinId={selected} className="size-24 rounded-[2px] border max-sm:size-14 border-edge/25 bg-[linear-gradient(#efe9d6_0_62%,#c9d7a4_62%_100%)]!" />
      <b className="text-sm [overflow-wrap:anywhere]">{nameOf(selected)}</b>
      {changed ? <span className="flex items-center gap-1 text-muted">
        <SpriteFace skinId={original} className="size-6 rounded-[2px]" />原形象 → <span className="font-bold text-human">待保存</span>
      </span> : <span className="text-muted">当前形象</span>}
      {changed && <PixelButton tone="quiet" className="min-h-8 text-xs" disabled={disabled} onClick={() => select(original)}>恢复原形象</PixelButton>}
    </div>
    <div className="@container grid min-w-0 content-start gap-2">
      {(options.kind === "idle" || options.kind === "loading") &&
        <p role="status" className="text-xs text-muted">正在读取形象…</p>}
      {options.kind === "failed" && <p role="alert" className="text-xs text-danger">
        可选形象读取失败，{describeFailure(options.failure)}。仍可编辑文字。
        <PixelButton disabled={disabled} onClick={refresh}>重试读取形象</PixelButton>
      </p>}
      {(options.kind === "empty" || (options.kind === "ready" && !choices.length)) &&
        <p role="status" className="text-xs text-muted">暂无可选形象。</p>}
      {changed && (options.kind === "empty" || options.kind === "ready") && !choices.some(s => s.id === selected) &&
        <p role="alert" className="text-xs text-danger">待换形象已不可选，请重新选择或恢复原形象。</p>}
      {names.length > 1 && <div role="tablist" aria-label="形象系列" className="grid grid-cols-2 gap-1 @min-[300px]:grid-cols-4">
        {names.map(name => <button key={name} type="button" role="tab" aria-selected={name === current}
          onClick={() => setTab(name)}
          className="min-h-9 cursor-pointer rounded-[3px] border-2 border-transparent px-1 text-xs whitespace-nowrap text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold aria-selected:border-edge aria-selected:bg-raise aria-selected:font-bold aria-selected:text-text">
          {name} <span className="font-hud text-[10px] tabular-nums @max-[400px]:hidden">{series.get(name)?.length}</span>
        </button>)}
      </div>}
      {Array.from(series, ([name, skins]) => <fieldset key={name} disabled={disabled} hidden={name !== current} className="min-w-0">
        <legend className="sr-only">{name}</legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5">
          {skins.map(skin => <label key={skin.id}
            className="relative grid min-h-11 cursor-pointer justify-items-center gap-0.5 rounded-[3px] border-2 border-transparent bg-raise px-1 pt-2 pb-1.5 text-center text-[11px] text-muted [overflow-wrap:anywhere] hover:border-edge/40 has-checked:border-edge has-checked:bg-gold/35 has-checked:text-text has-checked:shadow-key has-focus-visible:outline-2 has-focus-visible:outline-gold">
            <input type="radio" name="skinId" value={skin.id} data-testid={"card-sprite-" + skin.id}
              className="sr-only" checked={selected === skin.id}
              onChange={() => select(skin.id)} />
            <SpriteFace skinId={skin.id} className="size-12 rounded-[2px]" />
            {skin.name}
            {skin.id === original && <span className="absolute top-0.5 right-0.5 rounded-[2px] bg-edge px-0.5 text-[9px] leading-3 text-on-human">现</span>}
          </label>)}
        </div>
      </fieldset>)}
    </div>
  </div>
}
