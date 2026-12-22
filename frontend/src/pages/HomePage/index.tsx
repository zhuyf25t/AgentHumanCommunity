import type { AccountId } from '../../apis/identity/objects/AccountId'
import { HubLayout } from '../../app/navigation/HubLayout'
import { NeedLogin } from '../../app/navigation/NeedLogin'
import { usePageTitle } from '../../app/navigation/usePageTitle'
import { getSessionVersion, useSession } from '../../app/session/sessionStore'
import { ChatDock } from '../../features/chat/ChatDock'
import { showDockView } from '../../features/chat/chatStore'
import type { DockView } from '../../features/chat/objects/DockView'
import { useHome } from './useHome'

const viewTitles: Readonly<Record<DockView, string>> = { list: '消息', contacts: '通讯录', requests: '请求' }

export default function HomePage() {
  const s = useSession()
  if (s.kind !== 'signedIn' || s.actor.via !== 'Human') {
    return <NeedLogin title="登录后看消息" reason="私聊、圈聊和好友请求都收在这里。" />
  }
  const me = s.actor.account.id
  return <SignedInHome key={me + getSessionVersion()} me={me} />
}

function SignedInHome({ me }: { me: AccountId }) {
  const home = useHome(me)
  usePageTitle(viewTitles[home.view])
  return <HubLayout active={home.view} onHomeView={showDockView}>
    <div data-testid="home-page" className="h-full">
      <ChatDock variant="home" accountId={me}
        conversation={home.conversation} refresh={home.refresh} />
    </div>
  </HubLayout>
}
