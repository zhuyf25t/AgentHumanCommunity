import { useSyncExternalStore, type ReactElement } from "react"
import { Link } from "react-router"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import type { PlayerCard } from "../../../apis/profile/objects/PlayerCard"
import type { Relations } from "../../../apis/social/objects/apiTypes/Relations"
import type { HomeTarget } from "../../../app/navigation/HomeTarget"
import { PixelIcon } from "../../../components/ui/PixelIcon"
import { AboutBlock, CampusLine } from "../../../features/profile/components/CampusBadges"
import { SpriteFace } from "../../../features/profile/components/SpriteFace"
import { readSpriteAtlas, skinName, subscribeSpriteAtlas } from "../../../platform/art/spriteAtlas"
import { directoryRelation } from "../functions/directoryRelation"

type Props = {
  me: AccountId
  cards: readonly PlayerCard[]
  relations: Relations | null
  loading: boolean
}

const labels = {
  self: ["这是你", "bg-human/15 text-human"],
  incoming: ["待我处理", "bg-hp/15 text-danger"],
  permanent: ["永久好友", "bg-mp/15 text-sky-300"],
  temporary: ["临时好友", "bg-human/15 text-human"],
  outgoing: ["等待回复", "bg-raise text-muted"],
  blocked: ["已屏蔽", "bg-raise text-muted line-through"]
} satisfies Record<NonNullable<ReturnType<typeof directoryRelation>["tag"]>, [string, string]>

export function PlayerCards({ me, cards, relations, loading }: Props): ReactElement | null {
  const atlas = useSyncExternalStore(subscribeSpriteAtlas, readSpriteAtlas)
  const now = Date.now()
  if (!cards.length) return null
  return <ul aria-label="玩家名片" aria-busy={loading}
    className="grid list-none grid-cols-[repeat(auto-fill,minmax(min(250px,100%),1fr))] gap-3">
    {cards.map(({ accountId, handle, face }) => {
      const { tag, chat } = directoryRelation(relations, me, accountId, now)
      const badge = tag && <span data-testid="directory-relation" data-kind={tag}
        className={"shrink-0 rounded-full px-2 text-[11px] leading-5 " + labels[tag][1]}>{labels[tag][0]}</span>
      return <li key={accountId} data-testid="directory-card"
        className={"grid min-w-0 content-start gap-2.5 rounded-panel border bg-panel-solid p-4 [overflow-wrap:anywhere] " +
          (tag === "self" ? "border-human/50" : "border-line")}>
        <div className="flex items-center gap-3">
          <SpriteFace skinId={face.skinId} className="size-12 shrink-0 rounded-[10px]" />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold">{face.displayName}</h2>
            <p className="text-xs text-muted">@{handle}</p>
          </div>
          {tag === "incoming" ? <Link to="/home" className="shrink-0"
            state={{ view: "requests" } satisfies HomeTarget}>{badge}</Link> : badge}
        </div>
        <span className="text-xs text-muted">{atlas ? skinName(atlas, face.skinId) : face.skinId}</span>
        <CampusLine face={face} />
        {face.bio && <p className="whitespace-pre-line text-sm">{face.bio}</p>}
        {face.about && <AboutBlock about={face.about} />}
        {face.tags.length > 0 && <ul aria-label="标签" className="flex flex-wrap gap-1">
          {face.tags.map(t => <li key={t} className="rounded-md bg-raise px-1.5 text-xs text-muted">{t}</li>)}
        </ul>}
        {chat && <Link to="/home" data-testid="directory-chat" state={{ open: chat } satisfies HomeTarget}
          className="mt-1 inline-flex items-center gap-2 justify-self-start rounded-control bg-raise px-3 py-2 text-xs hover:bg-raise-2"
          aria-label={"和 " + face.displayName + " 私聊"}><PixelIcon name="mail" className="size-4" />私聊</Link>}
      </li>
    })}
  </ul>
}
