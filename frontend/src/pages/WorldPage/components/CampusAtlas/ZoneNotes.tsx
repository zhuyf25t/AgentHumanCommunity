import { useEffect, useState } from 'react'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { readAmong } from '../../functions/map/readNotes'
import { openVolume } from '../../functions/map/volume'
import type { ZoneInscriptions } from '../../objects/map/ZoneInscriptions'
import { FoundNotes } from './FoundNotes'

// 这一片还有多少处没看过。只是告诉人还有东西可看，不催；看过的可以再翻出来读。
export function ZoneNotes({ zone, name }: { zone: ZoneId; name: string }): React.JSX.Element {
  const account = useLiveWorldSelect(live => live.accountId)
  const [volume, setVolume] = useState<ZoneInscriptions | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let current = true
    openVolume(zone).then(next => { if (current) setVolume(next) }, () => undefined)
    return () => { current = false }
  }, [zone])
  const scenes = volume ? Object.entries(volume) : []
  const total = scenes.reduce((sum, [, lines]) => sum + Object.keys(lines).length, 0)
  const found = account ? scenes.map(([scene, lines]) => ({ scene, texts: readAmong(account, scene, Object.values(lines)) }))
    .filter(({ texts }) => texts.length) : []
  const read = found.reduce((sum, { texts }) => sum + texts.length, 0)
  return <div className="flex min-h-4 items-center justify-between gap-2 text-xs text-muted">
    <span data-testid="atlas-notes">
      {!total ? null : !read ? `这一片藏着 ${total} 处文字，走近了就能看。`
        : read < total ? `${total} 处文字，看过 ${read} 处` : `${total} 处文字都看过了`}
    </span>
    {read > 0 && <button type="button" data-testid="atlas-found" aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="-my-1 min-h-6 shrink-0 cursor-pointer rounded-[3px] px-1 text-text underline underline-offset-2 hover:bg-raise focus-visible:outline-2 focus-visible:outline-gold pointer-coarse:-my-2.5 pointer-coarse:min-h-9">
      翻翻看过的</button>}
    {open && <FoundNotes name={name} found={found} left={total - read} close={() => setOpen(false)} />}
  </div>
}
