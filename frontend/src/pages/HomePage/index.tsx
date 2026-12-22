import { Link } from 'react-router'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import { HubLayout } from '../../app/navigation/HubLayout'
import { usePageTitle } from '../../app/navigation/usePageTitle'
import { getSessionVersion, useSession } from '../../app/session/sessionStore'
import { pixelPrimaryClass } from '../../components/ui/PixelButton'
import { ChatDock } from '../../features/chat/ChatDock'
import { showDockView } from '../../features/chat/chatStore'
import type { DockView } from '../../features/chat/objects/DockView'
import { useHome } from './useHome'

const viewTitles: Readonly<Record<DockView, string>> = { list: '消息', contacts: '通讯录', requests: '请求' }

export default function HomePage() {
  const s = useSession()
  if (s.kind !== 'signedIn' || s.actor.via !== 'Human') {
    return <main className="grid h-full place-items-center bg-ground p-6 text-center">
      <div className="grid max-w-sm gap-3 rounded-panel border-2 border-edge bg-panel p-6 shadow-pixel">
        <h1 className="m-0 text-lg font-bold">先登录，再来看看你的社交</h1>
        <Link to="/login" className={pixelPrimaryClass}>登录</Link>
      </div>
    </main>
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
