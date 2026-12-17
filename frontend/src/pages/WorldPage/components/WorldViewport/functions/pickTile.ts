import type { AccountId } from '../../../../../apis/identity/objects/AccountId'
import type { Tile } from '../../../../../apis/world/objects/Tile'
import type { AvatarView } from '../../../../../apis/world/objects/avatars/AvatarView'
import type { SceneId } from '../../../../../apis/world/objects/campus/SceneId'
import { tileIndex, canStand, portalAt } from '../../../functions/map/terrain'
import type { SceneArt } from '../../../objects/map/SceneArt'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'

export function pickTile(
  tile: Tile, grid: TerrainGrid, art: SceneArt, visible: ReadonlySet<number>,
  avatars: readonly AvatarView[], canMove: boolean
): { kind: 'people'; ids: readonly AccountId[] }
 | { kind: 'portal'; entrance: Tile; destination: SceneId }
 | { kind: 'inspect'; tile: Tile; text: string }
 | { kind: 'walk'; target: Tile }
 | { kind: 'reject' }
 | { kind: 'ignore' } {
  const i = tileIndex(grid, tile)
  if (i < 0 || !visible.has(i) || grid.scene !== art.scene || grid.release !== art.release)
    return { kind: 'ignore' }
  const ids = avatars.filter(a => a.scene === grid.scene && tileIndex(grid, a.tile) === i).map(a => a.accountId)
  if (ids.length) return { kind: 'people', ids }
  const destination = portalAt(grid, tile)
  if (destination) return { kind: 'portal', entrance: tile, destination }
  const text = art.inspect.get(i)
  if (text) return { kind: 'inspect', tile, text }
  if (!canMove) return { kind: 'ignore' }
  return canStand(grid, tile) ? { kind: 'walk', target: tile } : { kind: 'reject' }
}
