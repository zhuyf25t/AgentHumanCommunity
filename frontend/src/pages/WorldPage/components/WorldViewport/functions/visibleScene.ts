import type { ConversationId } from '../../../../../apis/chat/objects/ConversationId'
import type { AccountId } from '../../../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../../../apis/social/objects/circles/Circle'
import type { AvatarView } from '../../../../../apis/world/objects/avatars/AvatarView'
import type { ThreadHistory } from '../../../../../features/chat/objects/ThreadHistory'
import { phaseLabel } from '../../../../../features/social/functions/circlePhase'
import { circleStyle } from '../../../functions/map/circleStyle'
import { tileIndex } from '../../../functions/map/terrain'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'
import type { CircleShape } from '../objects/CircleShape'

export function visibleAvatars(
  grid: TerrainGrid, visible: ReadonlySet<number>, roster: ReadonlyMap<AccountId, AvatarView>
): readonly AvatarView[] {
  return [...roster.values()].filter(avatar => {
    const i = tileIndex(grid, avatar.tile)
    return avatar.scene === grid.scene && i >= 0 && visible.has(i)
  })
}

export function orderOnTile(
  candidates: readonly AvatarView[], friends: ReadonlySet<AccountId>,
  histories: ReadonlyMap<ConversationId, ThreadHistory>
): readonly AvatarView[] {
  const groups = new Map<string, AvatarView[]>()
  for (const avatar of candidates) {
    const key = avatar.scene + '/' + avatar.tile.x + '/' + avatar.tile.y
    const group = groups.get(key)
    if (group) group.push(avatar)
    else groups.set(key, [avatar])
  }
  if (groups.size === candidates.length) return candidates
  const recent = new Map<AccountId, string>()
  for (const history of histories.values()) {
    for (const { author, sentAt } of history.messages) {
      if (author.kind === 'Player' && (recent.get(author.id) ?? '') < sentAt) recent.set(author.id, sentAt)
    }
  }
  const rank = (a: AvatarView) => friends.has(a.accountId) ? 0 : a.controller.kind === 'Human' ? 1 : 2
  return [...groups.values()].flatMap(group => group.sort((a, b) =>
    rank(a) - rank(b) ||
    (recent.get(b.accountId) ?? '').localeCompare(recent.get(a.accountId) ?? '') ||
    a.accountId.localeCompare(b.accountId)))
}

export function visibleCircles(
  grid: TerrainGrid, visible: ReadonlySet<number>, nearby: readonly Circle[], radius: number, nowMs: number
): readonly CircleShape[] {
  const result: CircleShape[] = []
  for (const { id, scene, center, name, phase } of nearby) {
    const i = tileIndex(grid, center)
    if (scene !== grid.scene || i < 0 || !visible.has(i)) continue
    const style = circleStyle(phase)
    if (style) result.push({ id, center, radius, style, label: name + ' · ' + phaseLabel(phase, nowMs) })
  }
  return result
}
