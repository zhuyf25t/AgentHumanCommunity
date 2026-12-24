import type { CrowdMap } from '@/objects/community/apiTypes/CrowdMap'
import type { Circle } from '@/objects/social/Circle'
import type { MapMeta } from '@/objects/world/MapMeta'
import type { Tile } from '@/objects/world/Tile'
import { phaseLabel } from '@/pages/functions/social/circlePhase'
import { useSocial } from '@/pages/stores/social/socialStore'
import { useLiveWorldSelect } from '@/pages/stores/world/liveWorldStore'
import type { Resource } from '@/system/async/Resource'
import { circleStyle } from '../functions/map/circleStyle'
import { tileToFraction } from '../functions/map/mapProjection'

export function useMapMarkers(
  map: MapMeta | null, snapshot: Resource<CrowdMap> | undefined, preview?: readonly Circle[]
) {
  const { relations } = useSocial()
  const owner = useLiveWorldSelect(live => live.accountId)
  const data = snapshot?.kind === 'ready' && snapshot.data.scene === map?.scene ? snapshot.data : null
  const inBounds = (tile: Tile) => !!map && tile.x >= 0 && tile.x < map.width && tile.y >= 0 && tile.y < map.height
  const position = (tile: Tile) => {
    if (!map) return {}
    const { fx, fy } = tileToFraction(tile, map)
    return { left: fx * 100 + '%', top: fy * 100 + '%' }
  }
  const joined = preview ?? relations?.circles.filter(circle => owner && circle.members.includes(owner)) ?? []
  const circles = joined.flatMap(circle => {
    if (circle.scene !== map?.scene || !inBounds(circle.center)) return []
    const style = circleStyle(circle.phase)
    if (!style) return []
    const label = circle.name + ' · ' + phaseLabel(circle.phase, Date.now())
    return [{ circle, style, label, pos: position(circle.center) }]
  })
  const groups = data?.crowds.filter(crowd => inBounds(crowd.center)) ?? []
  return { data, groups, circles, position }
}
