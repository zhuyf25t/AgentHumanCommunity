import type { ReactNode } from 'react'
import { pixelPanelClass } from '../../components/ui/PixelPanel'
import { CampusBackdrop } from '../../features/world/components/CampusBackdrop'

// 整页只说一件事时的样子：找不到页面、打不开、无法确认登录。底景与登录页一致。
export function PageNotice({ title, detail, mark, alert = false, children }: {
  title: string
  detail: string
  mark?: string
  alert?: boolean
  children: ReactNode
}) {
  return <main role={alert ? 'alert' : undefined} className="relative isolate grid h-full min-h-full place-items-center p-5 text-center">
    <CampusBackdrop />
    <div className={pixelPanelClass + ' grid w-full max-w-sm justify-items-center gap-3 bg-panel-solid! px-6 py-7'}>
      {mark && <span aria-hidden="true" className="font-hud text-3xl text-edge/40">{mark}</span>}
      <h1 className="text-lg font-bold text-balance">{title}</h1>
      <p className="text-sm leading-6 text-pretty text-muted">{detail}</p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">{children}</div>
    </div>
  </main>
}
