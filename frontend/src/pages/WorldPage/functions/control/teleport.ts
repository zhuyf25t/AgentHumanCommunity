import type { Tile } from '@/apis/world/objects/Tile'
import type { GameRules } from '@/apis/world/objects/GameRules'
import { MpSchema, type Mp } from '@/apis/world/objects/avatars/Mp'
import type { Failure } from '@/platform/http/Failure'
import { describeFailure } from '@/platform/http/describeFailure'
import type { WorldControl } from '../../objects/WorldControl'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { canStand } from '../map/terrain'

export function teleportCost(from: Tile, target: Tile, rules: GameRules): Mp {
  const distance = Math.hypot(target.x - from.x, target.y - from.y)
  return MpSchema.parse(Math.min(rules.teleportMaxCost, rules.teleportBaseCost + distance * rules.teleportCostPerTile))
}

export function teleportPreview(
  control: WorldControl, grid: TerrainGrid | null, target: Tile | null,
  mp: Mp | null, rules: GameRules
): { cost: Mp | null; reason: string | null } {
  if (!control.avatar || control.away) return { cost: null, reason: '请先进入片区' }
  if (!grid || grid.scene !== control.avatar.scene) return { cost: null, reason: '正在加载当前场景' }
  if (!target) return { cost: null, reason: '请在地图上选择落点' }
  if (!canStand(grid, target)) return { cost: null, reason: '请选择可站立的空地，不能穿越到门或障碍物上' }
  const cost = teleportCost(control.avatar.tile, target, rules)
  if (!control.canMove) return { cost, reason: '请先接管角色，再确认穿越' }
  if (mp === null) return { cost, reason: '正在确认 MP 余额' }
  return { cost, reason: mp < cost ? 'MP 不足，请稍后再试' : null }
}

export function teleportFailure(failure: Failure): string {
  if (failure.kind === 'command') {
    switch (failure.error.kind) {
      case 'NotEnoughMp': return 'MP 不足，当前余额为 ' + failure.error.current
      case 'Invalid': return '该处不能穿越，请重新选择空地'
      case 'Conflict': return failure.error.reason === 'noFreeLanding'
        ? '附近没有可用落点，请另选位置'
        : '请检查是否仍在原场景，再次确认穿越'
      case 'Forbidden': return '当前无法操控角色，请检查托管设置'
    }
  }
  return describeFailure(failure)
}
