import type { AccountId } from '../../objects/identity/AccountId'
import { HubLayout } from '../components/navigation/HubLayout'
import { NeedLogin } from '../components/navigation/NeedLogin'
import { usePageTitle } from '../hooks/navigation/usePageTitle'
import { getSessionVersion, useSession } from '../../system/session/sessionStore'
import { ChatDock } from '../components/chat/ChatDock'
import { showDockView } from '../stores/chat/chatStore'
import type { DockView } from '../objects/chat/DockView'
import { useHome } from './hooks/useHome'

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
