import { useSessionLapsed } from '@/system/session/sessionStore'

// 登录中途失效时，页面会退回访客的样子。说一声缘由，别让人以为自己被踢了。
export function LapsedNote({ className = '' }: { className?: string }) {
  const lapsed = useSessionLapsed()
  return lapsed && <p role="status" data-testid="session-lapsed"
    className={'rounded-[3px] border-l-[3px] border-human bg-human/10 px-2.5 py-1.5 text-left text-sm leading-6 text-text ' + className}>
    登录已经失效，重新登录就能接着来。
  </p>
}
