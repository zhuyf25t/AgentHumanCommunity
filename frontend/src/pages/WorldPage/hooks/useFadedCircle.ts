import { useEffect, useRef, useState } from 'react'
import type { AccountId } from '@/objects/identity/AccountId'
import type { Circle } from '@/objects/social/Circle'
import type { AvatarView } from '@/objects/world/AvatarView'
import { insideCircle } from '../../functions/social/circlePhase'

const SHOW_MS = 8000

function deadline({ phase }: Circle): number | null {
  return phase.kind === 'Proposed' ? Date.parse(phase.expiresAt) : null
}

/** 自己站在里面的圈到点没成，返回它的名字，几秒后自动收起。主动离开或走远不算。 */
export function useFadedCircle(me: AccountId | null, here: Pick<AvatarView, 'scene' | 'tile'> | null,
  circles: readonly Circle[] | null, radius: number | undefined): string | null {
  const waiting = useRef<Circle | null>(null)
  const [faded, setFaded] = useState<{ name: string } | null>(null)
  const scene = here?.scene
  const x = here?.tile.x
  const y = here?.tile.y

  useEffect(() => {
    if (!me || !here || !circles || radius === undefined) return
    const within = (circle: Circle) => circle.scene === here.scene && insideCircle(here.tile, circle, radius)
    const old = waiting.current
    const latest = old && circles.find(circle => circle.id === old.id)
    if (old && (!latest || latest.phase.kind === 'Dissolved')) {
      waiting.current = null
      const due = deadline(old)
      if (due !== null && Date.now() >= due - 1000 && within(old)) setFaded({ name: old.name })
    }
    const mine = circles.find(circle => deadline(circle) !== null && circle.members.includes(me) && within(circle))
    if (mine) waiting.current = mine
    else if (latest && deadline(latest) === null) waiting.current = null
  }, [me, circles, radius, scene, x, y])

  useEffect(() => {
    if (!faded) return
    const timer = window.setTimeout(() => setFaded(null), SHOW_MS)
    return () => window.clearTimeout(timer)
  }, [faded])
  return faded?.name ?? null
}
