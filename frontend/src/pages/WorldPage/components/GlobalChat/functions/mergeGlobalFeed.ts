import type { GlobalChatPage } from '@/objects/community/apiTypes/GlobalChatPage'
import type { GlobalLine } from '@/objects/community/GlobalLine'
import type { GlobalSpeechGate } from '@/objects/community/GlobalSpeechGate'
import type { GlobalFeed } from '../objects/GlobalFeed'

// 服务端返回的列表决定顺序。发送回执可提前显示，但只有读取列表才能推进游标。
function mergeLines(old: readonly GlobalLine[], fresh: readonly GlobalLine[], nowMs: number): readonly GlobalLine[] {
  const cutoff = nowMs - 30 * 60_000
  const received = new Set(fresh.map(line => line.id))
  return [...old.filter(line => !received.has(line.id)), ...fresh]
    .filter(line => Date.parse(line.at) >= cutoff).slice(-200)
}

function trimReported(lines: readonly GlobalLine[], old: GlobalFeed | null) {
  return new Set(lines.filter(line => old?.reported.has(line.id)).map(line => line.id))
}

export function applyGlobalPage(old: GlobalFeed | null, page: GlobalChatPage, nowMs: number): GlobalFeed {
  const lines = mergeLines(old?.lines ?? [], page.lines, nowMs)
  return {
    after: page.lines.at(-1)?.id ?? old?.after ?? null,
    gate: page.gate, lines, reported: trimReported(lines, old)
  }
}

export function applyGlobalPost(old: GlobalFeed, line: GlobalLine, nowMs: number): GlobalFeed {
  if (old.lines.some(item => item.id === line.id)) return old
  const lines = mergeLines(old.lines, [line], nowMs)
  return { ...old, lines, reported: trimReported(lines, old) }
}

export function speakNote(gate: GlobalSpeechGate, nowMs: number): string | null {
  switch (gate.kind) {
    case 'Allowed': return null
    case 'NewAccount': {
      const left = Date.parse(gate.canSpeakAt) - nowMs
      return left > 0 ? '新账号注册满 10 分钟后才能发言，还需约 ' + Math.ceil(left / 60_000) + ' 分钟' : null
    }
    case 'Muted': {
      const end = Date.parse(gate.canSpeakAt)
      return end > nowMs ? '全服禁言至 ' + new Date(end).toLocaleString('zh-CN') : null
    }
    default: return gate satisfies never
  }
}
