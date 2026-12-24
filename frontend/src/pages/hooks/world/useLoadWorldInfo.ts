import { useEffect } from 'react'
import { GetWorldInfoAPI } from '@/apis/world/GetWorldInfoAPI'
import { readAssets, subscribeAssets, type ActiveAssets } from '@/system/art/resources'
import { beginWorldInfo, useWorldInfoState } from '../../stores/world/worldStore'

function load(index: ActiveAssets | null) {
  const finish = beginWorldInfo(index?.release)
  if (finish) void new GetWorldInfoAPI().send().then(finish)
}

export function useLoadWorldInfo(): void {
  const idle = useWorldInfoState().kind === 'idle'
  useEffect(() => {
    const unsubscribe = subscribeAssets(load)
    load(readAssets())
    return unsubscribe
  }, [])
  useEffect(() => { if (idle) load(readAssets()) }, [idle])
}
