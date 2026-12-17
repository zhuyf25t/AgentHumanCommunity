import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { GetCommunityInfoAPI } from '../../apis/community/GetCommunityInfoAPI'
import type { CommunityInfo } from '../../apis/community/objects/apiTypes/CommunityInfo'
import { PixelButton } from '../../components/ui/PixelButton'
import { PixelPanel } from '../../components/ui/PixelPanel'
import type { CommandState } from '../../platform/async/CommandState'
import { CredentialForm, type AuthMode } from './CredentialForm'

function useRegistrationPolicy(mode: AuthMode) {
  const [policy, setPolicy] = useState<CommandState<CommunityInfo>>({ kind: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const [rejected, setRejected] = useState(false)
  useEffect(() => {
    if (mode === 'login') return
    const controller = new AbortController()
    setPolicy({ kind: 'submitting' })
    queueMicrotask(async () => {
      if (controller.signal.aborted) return
      const result = await new GetCommunityInfoAPI().send(controller.signal)
      if (!controller.signal.aborted) setPolicy(result)
    })
    return () => controller.abort()
  }, [mode, attempt])
  function retry() {
    setAttempt(n => n + 1)
  }
  function onInviteRejected() {
    setRejected(true)
    retry()
  }
  // A rejection from the registration endpoint takes precedence over a possibly older public policy.
  const effective: CommandState<CommunityInfo> = rejected
    ? { kind: 'succeeded', result: { inviteRequired: true } } : policy
  return { policy: effective, onInviteRejected, retry }
}

function CampusBanner() {
  return <div aria-hidden="true" className="relative h-[66px] overflow-hidden border-b border-line bg-[linear-gradient(to_bottom,#f5c17e_0_72%,#edac70_72%_82%,#7cc36b_82%_90%,#69ad5b_90%)]">
    <div className="absolute top-[23px] left-[10%] h-1.5 w-12 bg-[#ffefd3] shadow-[8px_-6px_#ffefd3,20px_0_#ffefd3,225px_-9px_#ffefd3]" />
    <div className="absolute bottom-1.5 left-[49%] flex h-[25px] w-[110px] items-end justify-between border-t-4 border-[#855942] bg-[#ece2cf] px-3.5">
      <div className="absolute -inset-x-1 bottom-full mb-1 h-[5px] bg-[#8b574c] shadow-[0_-3px_#b5553f]" />
      <div className="absolute bottom-full left-[33px] mb-3 h-[18px] w-11 bg-[#b5553f] [clip-path:polygon(0_100%,0_75%,12%_75%,12%_50%,25%_50%,25%_25%,40%_25%,40%_0,60%_0,60%_25%,75%_25%,75%_50%,88%_50%,88%_75%,100%_75%,100%_100%)]" />
      {[1, 2, 3].map(n => <i key={n} className="h-[15px] w-3.5 border-t-[3px] border-[#764d41] bg-[#7fb2d9]" />)}
    </div>
    <div className="absolute bottom-1.5 left-[19%] h-[22px] w-1.5 bg-[#6b4a2f] shadow-[25px_5px_#6b4a2f]">
      <div className="absolute -top-2 -left-2 h-3.5 w-[22px] bg-[#3d8545] shadow-[0_-6px_#4c9a50,6px_-12px_#4c9a50,24px_5px_#3d8545,27px_-1px_#4c9a50]" />
    </div>
  </div>
}

export default function AuthPage({ mode }: { mode: AuthMode }) {
  return <AuthScreen key={mode} mode={mode} />
}

function AuthScreen({ mode }: { mode: AuthMode }) {
  const { policy, retry, onInviteRejected } = useRegistrationPolicy(mode)
  const registering = mode === 'register'
  const title = registering ? '注册账号' : '登录账号'
  useEffect(() => { document.title = title + ' · 人机共栖' }, [title])
  return <main className="grid min-h-dvh grid-cols-[minmax(0,1fr)] content-center justify-items-center bg-ground bg-[radial-gradient(rgb(214_232_245/0.07)_1px,transparent_1px)] bg-size-[12px_12px] px-5 py-8">
    <div className="w-full max-w-[432px]">
      <Link className="mb-3 inline-flex items-center gap-2 py-1 text-sm text-muted hover:text-text hover:underline" to="/">
        <span aria-hidden="true">←</span> 返回世界
      </Link>
      <PixelPanel className="overflow-hidden" role="region" aria-labelledby="auth-title">
        <CampusBanner />
        <div className="px-[clamp(20px,6vw,32px)] pt-6 pb-5">
          <h1 className="mb-[18px] text-2xl leading-[1.35] font-bold" id="auth-title">{title}</h1>
          {registering && policy.kind === 'failed' && <div role="status" className="mb-4 grid justify-items-start gap-2 text-sm text-muted">
            暂时无法读取注册设置，可以先填写资料。
            <PixelButton onClick={retry}>重新读取注册设置</PixelButton>
          </div>}
          <CredentialForm key={mode} mode={mode} policy={policy} onInviteRejected={onInviteRejected} />
          {registering && <p className="mt-3 text-xs leading-[1.5] text-muted [&_a]:text-text [&_a]:underline" data-testid="auth-privacy">
            邮箱只用于登录。其他玩家可查看你的公开名片，同场景的玩家能看到你的位置。私聊、圈聊和群聊记录保存在服务器上。
            注册即表示你同意<Link to="/terms" data-testid="auth-terms">使用约定</Link>和<Link to="/privacy" data-testid="auth-privacy-link">隐私说明</Link>。
          </p>}
          <p className="mt-[22px] border-t border-line pt-[15px] text-center text-sm text-muted">
            {registering ? '已有账号？' : '还没有账号？'} <Link className="font-bold text-text underline underline-offset-[3px]"
              to={registering ? '/login' : '/register'}>{registering ? '登录' : '注册'}</Link>
          </p>
        </div>
      </PixelPanel>
    </div>
  </main>
}
