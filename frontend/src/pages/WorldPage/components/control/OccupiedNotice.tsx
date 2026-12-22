import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Dialog } from '@/components/ui/Dialog'
import { PixelButton, pixelButtonClass } from '@/components/ui/PixelButton'
import { CampusBackdrop } from '@/features/world/components/CampusBackdrop'

export function OccupiedNotice({ takeOver }: { takeOver: () => boolean }) {
  const [phase, setPhase] = useState<'idle' | 'pending' | 'failed'>('idle')
  const timer = useRef<number | null>(null)
  useLayoutEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [takeOver])
  function request() {
    if (timer.current !== null) return
    if (!takeOver()) { setPhase('failed'); return }
    setPhase('pending')
    timer.current = window.setTimeout(() => {
      timer.current = null
      setPhase('failed')
    }, 10_000)
  }
  return <main className="fixed inset-0 isolate"><CampusBackdrop /><Dialog title="已在另一个窗口游玩" onDismiss={null}>
    <section className="grid gap-3" data-testid="occupied-notice">
      <p className="text-sm leading-6 text-muted">同一时间只有一个窗口能操控角色。在这里接管后，另一个窗口将暂停操作。只想聊天的话，不必接管。</p>
      {phase === 'failed' && <p role="status" className="text-sm text-danger">未能确认接管，请重试。</p>}
      {/* 接管排在前面，打开时焦点落在它上；视觉上仍在右侧。 */}
      <div className="mt-1 flex flex-row-reverse flex-wrap gap-2">
        <PixelButton autoFocus data-testid="take-over" pending={phase === 'pending'} onClick={request}
          tone="primary" className="min-h-10! px-5!">
          {phase === 'pending' ? '等待接管…' : '在此接管'}
        </PixelButton>
        <Link to="/home" className={pixelButtonClass + ' min-h-10! px-4!'}>去看消息</Link>
      </div>
    </section>
  </Dialog></main>
}
