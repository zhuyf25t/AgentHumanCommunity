import { useSyncExternalStore } from "react"
import type { PlayerCard } from "../../../apis/profile/objects/PlayerCard"
import { AboutBlock, CampusLine } from "../../../features/profile/components/CampusBadges"
import { SpriteFace } from "../../../features/profile/components/SpriteFace"
import { readSpriteAtlas, skinName, subscribeSpriteAtlas } from "../../../platform/art/spriteAtlas"
import type { CardPreviewData } from "../objects/CardPreviewData"

export function CardPreview({ handle, face }: {
  handle: PlayerCard["handle"]
  face: CardPreviewData
}) {
  const atlas = useSyncExternalStore(subscribeSpriteAtlas, readSpriteAtlas)
  return <aside aria-label="名片预览" className="grid min-w-0 content-start gap-2 [overflow-wrap:anywhere]">
    <h2 className="text-xs font-medium tracking-wide text-muted">别人点你时看到的名片</h2>
    <div className="grid min-w-0 gap-3 rounded-panel border border-line bg-panel-solid p-4 shadow-xl">
      <header className="flex items-center gap-3">
        <SpriteFace skinId={face.skinId} className="size-16 shrink-0 rounded-xl" />
        <div className="grid min-w-0 gap-0.5">
          <h3 className="text-lg font-bold">{face.displayName || "（未填写）"}</h3>
          <p className="text-xs text-muted">@{handle} · {atlas ? skinName(atlas, face.skinId) : face.skinId}</p>
          <CampusLine face={face} />
        </div>
      </header>
      <p className="whitespace-pre-wrap text-sm text-muted">{face.bio || "还没有简介。"}</p>
      {face.about && <AboutBlock about={face.about} open />}
      {face.tags.length > 0 && <div className="flex flex-wrap gap-1">
        {face.tags.map((tag, i) => <span key={i + "/" + tag}
          className="rounded-md bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
      </div>}
    </div>
    <p className="text-xs leading-relaxed text-muted">保存后，登录的玩家和他们的 Agent 可在目录和世界里看到你的名片。</p>
  </aside>
}
