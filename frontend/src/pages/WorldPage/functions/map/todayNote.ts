import { SceneIdSchema, type SceneId } from '@/apis/world/objects/campus/SceneId'
import { hasVolume, openVolume } from './volume'

export type TodayNote = { zone: string; scene: SceneId; text: string }

// 指路和说明用的文字离开原处就看不懂，不拿来做每日一处。
const guiding = /箭头|总图|往[东南西北]|MP/

function pick<T>(items: readonly T[], seed: string): T | undefined {
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193)
  return items[(hash >>> 0) % items.length]
}

/** 每天从开放的片区里挑一处文字。同一天、同样的开放片区，每个人看到的是同一处，容易碰上。 */
export async function todayNote(open: readonly string[], day: string): Promise<TodayNote | null> {
  const zone = pick([...open].sort().filter(hasVolume), day)
  if (!zone) return null
  try {
    const notes = Object.entries(await openVolume(zone) ?? {}).flatMap(([scene, lines]) =>
      Object.values(lines).filter(text => !guiding.test(text)).map(text => ({ scene, text })))
    const note = pick(notes, day + '/' + zone)
    const scene = SceneIdSchema.safeParse(note?.scene)
    return note && scene.success ? { zone, scene: scene.data, text: note.text } : null
  } catch {
    return null
  }
}
