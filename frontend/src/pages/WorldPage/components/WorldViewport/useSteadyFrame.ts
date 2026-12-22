import { useLayoutEffect, useRef, useState } from 'react'
import type { WorldRevision } from '../../../../apis/world/objects/WorldRevision'
import type { WorldFrame } from './objects/WorldFrame'

const ROSTER_WAIT_MS = 500

/**
 * 每次点地面走路，服务端都会更换位置版本，自己的位置和附近的人要等下一帧才到。
 * 等待期间沿用上一帧画面，不拆画布。这里只管显示，操作仍以最新的权威位置为准。
 * 调用方按场景设置 key，换场景时不会带来旧画面。
 */
export function useSteadyFrame(frame: WorldFrame | null, revision: WorldRevision | undefined): WorldFrame | null {
  const last = useRef<WorldFrame | null>(null)
  const [waiting, setWaiting] = useState(false)
  useLayoutEffect(() => {
    if (!last.current) return
    setWaiting(true)
    const timer = window.setTimeout(() => setWaiting(false), ROSTER_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [revision])
  const previous = last.current
  const shown = !frame ? previous
    : waiting && !frame.others.length && previous?.others.length ? { ...frame, others: previous.others } : frame
  useLayoutEffect(() => { last.current = shown })
  return shown
}
