import type { SceneId } from '@/apis/world/objects/campus/SceneId'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import type { ZoneInscriptions } from '../../objects/map/ZoneInscriptions'

const volumes = import.meta.glob<{ default: ZoneInscriptions }>('../../objects/map/inscriptions/*.ts')
const PATIENCE_MS = 2_000

export type Inscribe = (original: string) => string
const asIs: Inscribe = original => original

// 以地图原文为钥匙：物件挪了位置，文字跟着走；原文改了或撤了，就照实显示地图里的新文字。
// 文案是锦上添花，取不到或太慢都不能拦住进场。
export async function loadInscriptions(zone: ZoneId, scene: SceneId): Promise<Inscribe> {
  const open = volumes['../../objects/map/inscriptions/' + zone + '.ts']
  if (!open) return asIs
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const volume = await Promise.race([
      open(),
      new Promise<null>(resolve => { timer = setTimeout(resolve, PATIENCE_MS, null) })
    ])
    const lines = volume && Object.hasOwn(volume.default, scene) ? volume.default[scene] : undefined
    return lines ? original => Object.hasOwn(lines, original) ? lines[original] ?? original : original : asIs
  } catch {
    return asIs
  } finally {
    clearTimeout(timer)
  }
}
