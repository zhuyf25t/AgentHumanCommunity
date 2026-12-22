import { useEffect, useState } from 'react'
import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import { useSession } from '@/app/session/sessionStore'
import { sceneName } from '@/features/world/functions/sceneName'
import { hasRead } from '../../functions/map/readNotes'
import { todayNote, type TodayNote } from '../../functions/map/todayNote'

const today = () => {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-')
}

// 不知道去哪儿时，给一个由头。点它只是选中那片，进不进去仍由人决定。
export function AtlasToday({ zones, disabled, choose, compact = false }: {
  zones: readonly ZoneCount[]
  disabled: boolean
  choose: (id: ZoneId) => void
  /** 手机上地图下面只剩窄窄一条。 */
  compact?: boolean
}): React.JSX.Element | null {
  const session = useSession()
  const [note, setNote] = useState<TodayNote | null>(null)
  // 人数每几秒就变，只有开放的片区变了才重挑。
  const open = zones.filter(zone => zone.isOpen).map(zone => zone.zoneId).sort().join(' ')
  useEffect(() => {
    let current = true
    void todayNote(open ? open.split(' ') : [], today()).then(next => {
      if (current) setNote(next)
    })
    return () => { current = false }
  }, [open])
  const zone = zones.find(row => row.zoneId === note?.zone)
  if (!note || !zone) return null
  // 没收录中文名的场景只写片区，不把代号露给人看。
  const place = sceneName(note.scene)
  const where = place === note.scene ? zone.name : place.includes(zone.name) ? place : zone.name + ' · ' + place
  const read = session.kind === 'signedIn' && hasRead(session.actor.account.id, note.scene, note.text)
  return <button type="button" data-testid="atlas-today" disabled={disabled} onClick={() => choose(zone.zoneId)}
    className={'grid cursor-pointer rounded-panel border-2 border-edge/25 bg-panel-solid text-left hover:border-edge focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-wait ' + (compact ? 'gap-0.5 px-2.5 py-1.5' : 'gap-1.5 p-3')}>
    <span className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
      <b className="text-human">今日一处</b>{where}
      {read && <span data-testid="atlas-today-read" className="text-jade">✓ 去看过了</span>}
    </span>
    <span className={'font-prose text-text ' + (compact ? 'line-clamp-4 text-sm leading-[1.6]' : 'text-[15px] leading-7')}>{note.text}</span>
  </button>
}
