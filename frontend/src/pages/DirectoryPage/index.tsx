import { Link } from "react-router"
import type { AccountId } from "../../apis/identity/objects/AccountId"
import { HubContent } from "../../app/navigation/HubContent"
import { HubLayout } from "../../app/navigation/HubLayout"
import { getSessionVersion, useSession } from "../../app/session/sessionStore"
import { PixelButton } from "../../components/ui/PixelButton"
import { useSocialSync } from "../../features/social/hooks/useSocialSync"
import { useSocial } from "../../features/social/socialStore"
import { DirectorySearch } from "./components/DirectorySearch"
import { PlayerCards } from "./components/PlayerCards"
import { useDirectory } from "./useDirectory"

export default function DirectoryPage() {
  const s = useSession()
  if (s.kind !== "signedIn" || s.actor.via !== "Human") {
    return <Link data-testid="need-login" to="/login">请先登录</Link>
  }
  const me = s.actor.account.id
  return <SignedInDirectory key={me + "/" + getSessionVersion()} me={me} />
}

function SignedInDirectory({ me }: { me: AccountId }) {
  const search = useDirectory(me)
  const refresh = useSocialSync(me)
  const { relations, relationState } = useSocial()
  const { state } = search
  return <HubLayout active="people" title="用户目录">
    <HubContent title="寻找同学" subtitle="所有公开了名片的玩家。在世界里走近他们，点角色就能搭话。" wide>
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
