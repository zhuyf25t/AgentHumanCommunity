import type { ZoneInscriptions } from '../../objects/map/ZoneInscriptions'

const volumes = import.meta.glob<{ default: ZoneInscriptions }>('../../objects/map/inscriptions/*.ts')

export function hasVolume(zone: string): boolean {
  return Object.hasOwn(volumes, '../../objects/map/inscriptions/' + zone + '.ts')
}

/** 一个片区的文案册，用到才下载。没有这一册就是 null，下载失败会抛错。 */
export async function openVolume(zone: string): Promise<ZoneInscriptions | null> {
  const open = hasVolume(zone) ? volumes['../../objects/map/inscriptions/' + zone + '.ts'] : undefined
  return open ? (await open()).default : null
}
