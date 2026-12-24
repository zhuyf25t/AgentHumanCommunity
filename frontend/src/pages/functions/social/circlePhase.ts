import type { Circle } from '@/objects/social/Circle'
import type { CirclePhase } from '@/objects/social/CirclePhase'
import { ChannelNameSchema } from '@/objects/social/ChannelName'
import type { Tile } from '@/objects/world/Tile'
import { codePoints } from './socialText'

export function phaseLabel(phase: CirclePhase, nowMs: number): string {
  switch (phase.kind) {
    case 'Proposed': {
      const deadline = phase.expiresAt
      const seconds = Math.ceil((Date.parse(deadline) - nowMs) / 1000)
      if (seconds <= 0) return '处理中'
      return '接纳中 · ' + seconds + ' 秒'
    }
    case 'Settled': return '已固定'
    case 'Dissolved': return '已消散'
  }
}

export function insideCircle(self: Tile, circle: Circle, radius: number): boolean {
  return Math.hypot(self.x - circle.center.x, self.y - circle.center.y) <= radius
}

export function nameError(input: string): string | null {
  const name = input.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')
  if (!name.trim()) return '请输入名称'
  if (codePoints(name) > 24) return '名称不能超过 24 个字'
  return ChannelNameSchema.safeParse(name).success ? null : '名称包含无效字符'
}
