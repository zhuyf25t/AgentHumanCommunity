import { useEffect, useState } from "react"
import type { AccountId } from "../../objects/identity/AccountId"
import { HubContent } from "../components/navigation/HubContent"
import { HubLayout } from "../components/navigation/HubLayout"
import { NeedLogin } from "../components/navigation/NeedLogin"
import { getSessionVersion, useSession } from "../../system/session/sessionStore"
import { AgentSettingsPanel } from "./components/AgentSettingsPanel"
import { PairingPanel } from "./components/PairingPanel"
import { SetupGuide } from "./components/SetupGuide"
import { hasAnswers, keepAnswers } from "./stores/settingsDraftStore"

export default function AgentPage() {
  const session = useSession()
  if (session.kind !== "signedIn" || session.actor.via !== "Human") {
    return <NeedLogin title="登录后安排 Agent" reason="你不在的时候，它可以替你在园子里走走、和人聊聊。" />
  }
  const { id } = session.actor.account
  return <OwnerAgent key={id + "/" + getSessionVersion()} id={id} />
}

function OwnerAgent({ id }: { id: AccountId }) {
  // 上次填到一半的设置还在，就直接展开。
  const [open, setOpen] = useState(() => hasAnswers(id, getSessionVersion()))
  const [dirty, setDirty] = useState(false)
  const [paired, setPaired] = useState(false)
  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  function toggle() {
    if (open && dirty && !window.confirm("关闭设置将丢弃未保存的草稿，确认关闭吗？")) return
    if (open) keepAnswers(null)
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
