import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { LiveWorld } from '../../../../features/world/objects/LiveWorld'

/** 此刻在自己脚下画圈，会有几个人收到邀请。 */
export function withinReach({ self, others }: Pick<LiveWorld, 'self' | 'others'>, radius: number, blocked: readonly AccountId[]): number {
  if (!self) return 0
  const { scene, tile } = self.avatar
  let count = 0
  for (const [id, other] of others) {
    if (other.scene === scene && !blocked.includes(id) && Math.hypot(other.tile.x - tile.x, other.tile.y - tile.y) <= radius) count++
  }
  return count
}
