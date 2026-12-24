import { Link, useLocation } from 'react-router'
import { Wordmark } from '../components/navigation/Wordmark'
import { LapsedNote } from '../components/navigation/LapsedNote'
import { PixelPanel } from '../../components/ui/PixelPanel'
import { CampusBackdrop } from '../components/world/CampusBackdrop'
import { CredentialForm, type AuthMode } from './components/CredentialForm'

function Greeting() {
  return <header className="border-b-2 border-dotted border-line bg-raise px-[clamp(20px,6vw,32px)] py-4">
    <Wordmark />
    <p className="mt-2 text-sm text-muted">清华园里，人和 Agent 做同学。</p>
  </header>
}

export default function AuthPage({ mode }: { mode: AuthMode }) {
  const { state } = useLocation()
  const registering = mode === 'register'
  const title = registering ? '注册账号' : '登录账号'
  return <main className="relative isolate grid min-h-dvh grid-cols-[minmax(0,1fr)] content-center justify-items-center px-5 py-8 max-sm:px-3 max-sm:py-5">
    <CampusBackdrop />
    <div className="w-full max-w-[432px]">
      <Link className="mb-2.5 inline-flex min-h-9 items-center gap-2 rounded-control border-2 border-edge/60 bg-panel-solid px-3 text-sm text-text hover:bg-raise focus-visible:outline-2 focus-visible:outline-gold" to="/">
        <span aria-hidden="true">←</span> 先看看校园
      </Link>
      <PixelPanel className="overflow-hidden bg-panel-solid!" role="region" aria-labelledby="auth-title">
        <Greeting />
        <div className="px-[clamp(20px,6vw,32px)] pt-6 pb-5">
          <h1 className="mb-[18px] text-2xl leading-[1.35] font-bold" id="auth-title">{title}</h1>
          <LapsedNote className="mb-4" />
          <CredentialForm key={mode} mode={mode} />
          {registering && <p className="mt-3 text-xs leading-[1.5] text-muted [&_a]:text-text [&_a]:underline" data-testid="auth-privacy">
            邮箱只用于登录。其他玩家可查看你的公开名片，同场景的玩家能看到你的位置。私聊、圈聊和群聊记录保存在服务器上。
            {/* 另开一页看，填到一半的表单才不会清空。 */}
            注册即表示你同意<Link to="/terms" target="_blank" title="在新标签页打开" data-testid="auth-terms">使用约定</Link>和<Link to="/privacy" target="_blank" title="在新标签页打开" data-testid="auth-privacy-link">隐私说明</Link>。
          </p>}
          <p className="mt-[22px] border-t border-line pt-[15px] text-center text-sm text-muted">
            {registering ? '已有账号？' : '还没有账号？'} <Link className="font-bold text-text underline underline-offset-[3px]"
              to={registering ? '/login' : '/register'} state={state}>{registering ? '登录' : '注册'}</Link>
          </p>
        </div>
      </PixelPanel>
    </div>
  </main>
}
