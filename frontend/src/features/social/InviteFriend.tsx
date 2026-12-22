import { useEffect, useId, useRef, useState } from 'react'
import { GetLanInfoAPI } from '../../apis/system/GetLanInfoAPI'
import { PixelButton } from '../../components/ui/PixelButton'
import { PixelIcon } from '../../components/ui/PixelIcon'
import { useCopyText } from '../../platform/browser/useCopyText'
import { inviteUrls, isPublicInvite } from './functions/inviteUrls'

function UrlRow({ url }: { url: string }): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const { state, copy } = useCopyText()
  useEffect(() => {
    if (state === 'manual') {
      input.current?.focus()
      input.current?.select()
    }
  }, [state])
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
      <input ref={input} aria-label="邀请地址" readOnly value={url} data-testid="invite-url"
        onFocus={event => event.currentTarget.select()}
        className="min-w-0 rounded-control border-2 border-edge/30 bg-field px-2 py-1 font-[family-name:var(--font-hud)] text-xs" />
      <PixelButton data-testid="invite-copy" pending={state === 'writing'}
        aria-live="polite" onClick={() => void copy(url)}>
        {state === 'copied' ? '已复制' : state === 'manual' ? '请手动复制' : state === 'writing' ? '复制中…' : '复制'}
      </PixelButton>
    </div>
  )
}

export function InviteFriend({ placement }: { placement: 'world' | 'home' }): React.JSX.Element | null {
  const [urls, setUrls] = useState<readonly string[]>([])
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    const controller = new AbortController()
    void new GetLanInfoAPI().send(controller.signal).then(outcome => {
      if (!controller.signal.aborted) setUrls(inviteUrls(
        outcome.kind === 'succeeded' ? outcome.result.urls : [], window.location.origin
      ))
    })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (!open) return
    function onOutside(event: PointerEvent) {
      if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    window.addEventListener('pointerdown', onOutside)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onOutside)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  if (!urls.length) return null
  const home = placement === 'home'
  const online = isPublicInvite(urls)
  return (
    <div ref={box} className={'relative ' + (home ? 'max-md:min-w-0 max-md:flex-1' : 'flex min-w-0 flex-1')}>
      <button ref={trigger} type="button" data-testid="invite-friend" aria-expanded={open}
        aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}
        className={home
          ? 'flex h-9 w-full shrink-0 items-center gap-2.5 rounded-control px-2.5 text-left text-sm text-muted hover:bg-raise hover:text-text aria-expanded:bg-raise aria-expanded:text-text max-md:h-12 max-md:flex-col max-md:justify-center max-md:gap-1 max-md:px-0 max-md:text-[11px] max-md:leading-none max-md:whitespace-nowrap'
          : 'flex min-h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-[3px] text-[11px] leading-none whitespace-nowrap text-human hover:bg-raise focus-visible:outline-2 focus-visible:outline-gold'}>
        <PixelIcon name="invite" />邀请{home && <span className="max-md:hidden">朋友</span>}
      </button>
      {open && (
        <div id={id} role="dialog" aria-label="邀请朋友" data-testid="invite-panel"
          className={'absolute left-0 z-40 grid max-h-[70dvh] w-[280px] gap-2 overflow-y-auto rounded-panel border-2 border-edge bg-panel-solid p-3 text-xs shadow-[4px_4px_0_rgb(29_47_47/0.3)] max-md:fixed max-md:inset-x-3 max-md:top-24 max-md:w-auto ' +
            (home ? 'md:fixed md:left-[232px] md:-translate-y-full' : 'md:top-full md:mt-2')}>
          <b className="text-sm text-text">{online ? '把这个地址发给朋友' : '把这个地址发给同一 Wi-Fi 的朋友'}</b>
          {urls.map(url => <UrlRow key={url} url={url} />)}
          <p className="m-0 text-muted">{online
            ? '朋友在任何网络下（手机流量也可以）用浏览器打开、注册一个账号，就能和你进入同一个世界。'
            : '朋友用浏览器打开、注册一个账号，就能和你进入同一个世界。打不开时，看看开服电脑的防火墙是否允许了「专用网络」。'}</p>
        </div>
      )}
    </div>
  )
}
