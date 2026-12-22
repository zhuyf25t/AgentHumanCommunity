import { useEffect, useState } from 'react'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { countRead } from '../../functions/map/readNotes'
import { openVolume } from '../../functions/map/volume'
import type { ZoneInscriptions } from '../../objects/map/ZoneInscriptions'

// 这一片还有多少处没看过。只是告诉人还有东西可看，不催。
export function ZoneNotes({ zone }: { zone: ZoneId }): React.JSX.Element {
  const account = useLiveWorldSelect(live => live.accountId)
  const [volume, setVolume] = useState<ZoneInscriptions | null>(null)
  useEffect(() => {
    let current = true
    openVolume(zone).then(next => { if (current) setVolume(next) }, () => undefined)
    return () => { current = false }
  }, [zone])
  const scenes = volume ? Object.entries(volume) : []
  const total = scenes.reduce((sum, [, lines]) => sum + Object.keys(lines).length, 0)
  const read = account ? scenes.reduce((sum, [scene, lines]) => sum + countRead(account, scene, Object.values(lines)), 0) : 0
  return <p data-testid="atlas-notes" className="min-h-4 text-xs text-muted">
    {!total ? null : !read ? `这一片藏着 ${total} 处文字，走近了就能看。`
      : read < total ? `这一片的 ${total} 处文字，你看过 ${read} 处。` : `这一片的 ${total} 处文字，你都看过了。`}
  </p>
}
