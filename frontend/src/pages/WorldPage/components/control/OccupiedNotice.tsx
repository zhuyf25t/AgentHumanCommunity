import { useLayoutEffect, useRef, useState } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'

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
  return <Dialog title="已在另一个窗口游玩" onDismiss={null}>
    <section className="grid justify-items-center gap-3 text-center" data-testid="occupied-notice">
      <PixelIcon name="world" className="h-8 w-8 text-muted" />
      <p className="text-sm text-muted">同一时间只有一个窗口能操控角色。在这里接管后，另一个窗口将暂停操作。</p>
      {phase === 'failed' && <p role="status" className="text-danger">未能确认接管，请重试。</p>}
      <PixelButton autoFocus data-testid="take-over" pending={phase === 'pending'} onClick={request}
        className="min-h-10! bg-human! px-5! font-bold text-[#1d1206]!">
        {phase === 'pending' ? '等待接管…' : '在此接管'}
      </PixelButton>
    </section>
  </Dialog>
}
