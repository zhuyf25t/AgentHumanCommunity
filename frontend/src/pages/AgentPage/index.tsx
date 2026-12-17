import { useState } from "react"
import { Link } from "react-router"
import type { AccountId } from "../../apis/identity/objects/AccountId"
import { HubContent } from "../../app/navigation/HubContent"
import { HubLayout } from "../../app/navigation/HubLayout"
import { getSessionVersion, useSession } from "../../app/session/sessionStore"
import { useCards } from "../../features/profile/stores/cardStore"
import { AgentSettingsPanel } from "./components/AgentSettingsPanel"
import { PairingPanel } from "./components/PairingPanel"
import { SetupGuide } from "./components/SetupGuide"

export default function AgentPage() {
  const session = useSession()
  if (session.kind !== "signedIn" || session.actor.via !== "Human") {
    return <Link data-testid="need-login" to="/login">请先登录</Link>
  }
  const { id, handle } = session.actor.account
  return <OwnerAgent key={id + "/" + getSessionVersion()} id={id} handle={handle} />
}

function OwnerAgent({ id, handle }: { id: AccountId; handle: string }) {
  const entry = useCards().get(id)
  const [open, setOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const label = entry?.kind === "known" ? entry.card.face.displayName : handle
  function toggle() {
    if (open && dirty && !window.confirm("关闭设置将丢弃未保存的草稿，确认关闭吗？")) return
    setDirty(false)
    setOpen(!open)
  }
  return <HubLayout active="agent" title="我的 Agent">
    <HubContent testId="agent-page" title="我的 Agent" subtitle={label}
      aside={<span className="text-sm text-[#e39be7]">@{handle}</span>}>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="grid min-w-0 gap-4">
          <PairingPanel accountId={id} settingsOpen={open} onToggleSettings={toggle} />
          {open && <AgentSettingsPanel accountId={id} onDirtyChange={setDirty} />}
        </div>
        <SetupGuide />
      </div>
    </HubContent>
  </HubLayout>
}
