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

export function SkinPicker({ original, selected, options, disabled, refresh, select }: Props) {
  const [open, setOpen] = useState(false)
  const changed = selected !== original
  const choices = options.kind === "ready" ? options.data : []
  const series = new Map<string, Skin[]>()
  for (const skin of choices) {
    const group = series.get(skin.series)
    if (group) group.push(skin)
    else series.set(skin.series, [skin])
  }
  function avatar(id: SkinId, label: string) {
    return <span className="inline-flex min-w-0 items-center gap-2 text-xs [overflow-wrap:anywhere]">
      <SpriteFace skinId={id} className="size-10 shrink-0 rounded-lg" />
      {label} · {choices.find(s => s.id === id)?.name ?? id}
    </span>
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      {avatar(original, "原形象")}
      {changed && avatar(selected, "待换")}
      <PixelButton aria-expanded={open} disabled={disabled} onClick={() => {
        if (!open) refresh()
        setOpen(!open)
      }}>{open ? "收起形象" : "选择形象"}</PixelButton>
      {changed && <PixelButton disabled={disabled} onClick={() => select(original)}>恢复原形象</PixelButton>}
    </div>
    {(options.kind === "idle" || options.kind === "loading") &&
      <p role="status" className="text-xs text-muted">{options.kind === "idle" ? "形象尚未加载" : "正在读取形象…"}</p>}
    {options.kind === "failed" && <p role="alert" className="text-xs text-danger">
      可选形象读取失败，{describeFailure(options.failure)}。仍可编辑文字。
      <PixelButton disabled={disabled} onClick={refresh}>重试读取形象</PixelButton>
    </p>}
    {(options.kind === "empty" || (options.kind === "ready" && !choices.length)) &&
      <p role="status" className="text-xs text-muted">暂无可选形象。</p>}
    {changed && (options.kind === "empty" || options.kind === "ready") && !choices.some(s => s.id === selected) &&
      <p role="alert" className="text-xs text-danger">待换形象已不可选，请重新选择或恢复原形象。</p>}
    {open && Array.from(series, ([name, skins]) => <fieldset key={name} disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-xs text-muted">{name}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
        {skins.map(skin => <label key={skin.id}
          className="relative grid cursor-pointer justify-items-center gap-1 rounded-xl border border-line bg-raise px-2 pt-3 pb-2 text-center text-xs text-muted [overflow-wrap:anywhere] hover:border-human/40 has-checked:border-human/70 has-checked:bg-human/10 has-checked:text-text">
          <input type="radio" name="skinId" value={skin.id} data-testid={"card-sprite-" + skin.id}
            className="absolute top-2 left-2 size-3.5 accent-human" checked={selected === skin.id}
            onChange={() => select(skin.id)} />
          <SpriteFace skinId={skin.id} className="size-12 rounded-lg" />
          {skin.name}
        </label>)}
      </div>
    </fieldset>)}
  </div>
}
