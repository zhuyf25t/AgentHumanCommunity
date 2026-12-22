import { useState } from "react"
import type { AccountId } from "../../apis/identity/objects/AccountId"
import { HubContent } from "../../app/navigation/HubContent"
import { HubLayout } from "../../app/navigation/HubLayout"
import { NeedLogin } from "../../app/navigation/NeedLogin"
import { getSessionVersion, useSession } from "../../app/session/sessionStore"
import { AgentSettingsPanel } from "./components/AgentSettingsPanel"
import { PairingPanel } from "./components/PairingPanel"
import { SetupGuide } from "./components/SetupGuide"

export default function AgentPage() {
  const session = useSession()
  if (session.kind !== "signedIn" || session.actor.via !== "Human") {
    return <NeedLogin title="登录后安排 Agent" reason="你不在的时候，它可以替你在园子里走走、和人聊聊。" />
  }
  const { id } = session.actor.account
  return <OwnerAgent key={id + "/" + getSessionVersion()} id={id} />
}

function OwnerAgent({ id }: { id: AccountId }) {
  const [open, setOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [paired, setPaired] = useState(false)
  function toggle() {
    if (open && dirty && !window.confirm("关闭设置将丢弃未保存的草稿，确认关闭吗？")) return
    setDirty(false)
    setOpen(!open)
  }
  return <HubLayout active="agent">
    <HubContent testId="agent-page" title="我的 Agent" subtitle="你不在的时候，它可以替你在园子里走走、和人聊聊。">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="grid min-w-0 gap-4">
          <PairingPanel accountId={id} settingsOpen={open} onToggleSettings={toggle} onPairedChange={setPaired} />
          {open && <AgentSettingsPanel accountId={id} onDirtyChange={setDirty} />}
        </div>
        <SetupGuide paired={paired} />
      </div>
    </HubContent>
  </HubLayout>
}
