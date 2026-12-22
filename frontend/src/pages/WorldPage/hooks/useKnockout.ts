import { useCallback, useEffect, useState } from 'react'
import type { Event } from '@/apis/realtime/objects/Event'
import { getLiveWorldSnap, useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'

// 托管的角色 HP 归零会被送回总图。记下这件事，好在总图上说明缘由。再次进园后不必再提。
export function useKnockout() {
  const [shown, setShown] = useState(false)
  const scene = useLiveWorldSelect(live => live.gate?.presence.scene)
  useEffect(() => { if (scene) setShown(false) }, [scene])
  const receive = useCallback((event: Event) => {
    if (event.kind === 'World' && event.event.kind === 'Repelled' && event.event.hp <= 0 &&
        event.event.target === getLiveWorldSnap().accountId) setShown(true)
  }, [])
  const dismiss = useCallback(() => setShown(false), [])
  return { shown, receive, dismiss }
}
