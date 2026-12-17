import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { AvatarView } from '../../../../apis/world/objects/avatars/AvatarView'
import type { Tile } from '../../../../apis/world/objects/Tile'
import type { Nearby } from '../../objects/Nearby'

// others 必须来自当前场景的可见名单，不能传入目录或通讯录。
export function nearbyPlayers(
  self: Tile, others: Iterable<AvatarView>, radius: number, blocked: ReadonlySet<AccountId>
): readonly Nearby[] {
  const nearby: Nearby[] = []
  for (const { accountId, tile, controller } of others) {
    if (blocked.has(accountId)) continue
    const distance = Math.hypot(tile.x - self.x, tile.y - self.y)
    if (distance <= radius) nearby.push({ accountId, distance, controller })
  }
  return nearby.sort((a, b) => a.distance - b.distance || a.accountId.localeCompare(b.accountId))
}
