import { useSyncExternalStore } from "react"
import type { PlayerCard } from "../../../apis/profile/objects/PlayerCard"
import { AboutBlock, CampusLine } from "../../../features/profile/components/CampusBadges"
import { AvatarTile } from "../../../features/profile/components/AvatarTile"
import { readSpriteAtlas, skinName, subscribeSpriteAtlas } from "../../../platform/art/spriteAtlas"
import type { CardPreviewData } from "../objects/CardPreviewData"

export function CardPreview({ handle, face }: {
  handle: PlayerCard["handle"]
  face: CardPreviewData
}) {
  const atlas = useSyncExternalStore(subscribeSpriteAtlas, readSpriteAtlas)
  return <aside aria-label="名片预览" className="grid min-w-0 content-start gap-2 [overflow-wrap:anywhere]">
    <h2 className="text-xs font-medium tracking-wide text-muted">别人点你时看到的名片</h2>
    <div className="grid min-w-0 gap-3 rounded-panel border-2 border-edge bg-panel-solid p-4 shadow-pixel">
      <header className="flex items-end gap-3">
        <AvatarTile skinId={face.skinId} size="lg" />
        <div className="grid min-w-0 gap-0.5 pb-1">
          <h3 className={"leading-tight font-bold " + (Array.from(face.displayName).length > 9 ? "text-base" : "text-lg")}>{face.displayName || "（未填写）"}</h3>
          <p className="truncate text-xs text-muted">@{handle}</p>
          <p className="text-xs text-muted">{atlas ? skinName(atlas, face.skinId) : face.skinId}</p>
          <CampusLine face={face} />
        </div>
      </header>
      <p className="whitespace-pre-wrap text-sm text-muted">{face.bio || "还没有简介。"}</p>
      {face.about && <AboutBlock about={face.about} open />}
      {face.tags.length > 0 && <div className="flex flex-wrap gap-1">
        {face.tags.map((tag, i) => <span key={i + "/" + tag}
          className="rounded-[3px] border border-edge/20 bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
      </div>}
    </div>
    <p className="text-xs leading-relaxed text-muted">保存后，登录的玩家和他们的 Agent 可在目录和世界里看到你的名片。</p>
  </aside>
}
