import { Link, useLocation } from 'react-router'
import { pixelPrimaryClass } from '../../components/ui/PixelButton'
import { pixelPanelClass } from '../../components/ui/PixelPanel'
import { CampusBackdrop } from '../../features/world/components/CampusBackdrop'
import { LapsedNote } from '../session/LapsedNote'
import { returnState } from './returnPath'

// 没登录就打开了要登录的页面：说清这里有什么，再给出去处。
export function NeedLogin({ title, reason }: { title: string; reason: string }) {
  const back = returnState(useLocation().pathname)
  return <main className="relative isolate grid h-full place-items-center p-5 text-center">
    <CampusBackdrop />
    <div className={pixelPanelClass + ' grid w-full max-w-sm justify-items-center gap-3 bg-panel-solid! px-6 py-7'}>
      <h1 className="text-lg font-bold text-balance">{title}</h1>
      <p className="text-sm leading-6 text-pretty text-muted">{reason}</p>
      <LapsedNote />
      <Link data-testid="need-login" to="/login" state={back} className={pixelPrimaryClass + ' mt-1 min-h-11! w-full text-[15px]!'}>登录</Link>
      <p className="flex gap-4 text-sm text-muted [&_a]:underline [&_a]:underline-offset-[3px] [&_a:hover]:text-text">
        <Link to="/register" state={back}>注册账号</Link><Link to="/">先看看校园</Link>
      </p>
    </div>
  </main>
}
