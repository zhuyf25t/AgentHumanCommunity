import { useLocation, useNavigate } from "react-router"
import type { AccountId } from "../../objects/identity/AccountId"
import { HubContent } from "../components/navigation/HubContent"
import { HubLayout } from "../components/navigation/HubLayout"
import { NeedLogin } from "../components/navigation/NeedLogin"
import { getSessionVersion, useSession } from "../../system/session/sessionStore"
import { PixelButton } from "../../components/ui/PixelButton"
import { useSocialSync } from "../hooks/social/useSocialSync"
import { useSocial } from "../stores/social/socialStore"
import { DirectorySearch } from "./components/DirectorySearch"
import { PlayerCards } from "./components/PlayerCards"
import { DirectoryPlaceSchema } from "./objects/DirectoryPlace"
import { useDirectory } from "./hooks/useDirectory"

export default function DirectoryPage() {
  const s = useSession()
  if (s.kind !== "signedIn" || s.actor.via !== "Human") {
    return <NeedLogin title="登录后找同学" reason="园子里的人都有一张名片。登录后可以按显示名、用户名或标签找到他们。" />
  }
  const me = s.actor.account.id
  return <SignedInDirectory key={me + "/" + getSessionVersion()} me={me} />
}

function SignedInDirectory({ me }: { me: AccountId }) {
  // 搜到哪儿、翻到第几页记在这一条浏览历史里：去私聊再按返回，接着往下找。不进网址。
  const location = useLocation()
  const navigate = useNavigate()
  const saved = DirectoryPlaceSchema.safeParse(location.state)
  const search = useDirectory(me, saved.success && saved.data.owner === me ? saved.data : null,
    place => void navigate(location.pathname, { replace: true, state: place, preventScrollReset: true }))
  const refresh = useSocialSync(me)
  const { relations, relationState } = useSocial()
  const { state } = search
  return <HubLayout active="people">
    <HubContent title="找同学" subtitle="园子里每个人的名片都在这儿。想认识谁，就去世界里走近 TA，点一下角色搭话。" wide>
      <DirectorySearch {...search} />
      {relationState.kind === "failed" && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        暂时无法读取好友关系，仍可浏览名片。
        <PixelButton onClick={refresh}>重试读取关系</PixelButton>
      </div>}
      {state.page && <PlayerCards me={me} cards={state.page.data.cards}
        relations={relationState.kind === "ready" ? relations : null}
        loading={state.kind === "loading"} />}
    </HubContent>
  </HubLayout>
}
