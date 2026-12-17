import type { GlobalChatPage } from '../../../../apis/community/objects/apiTypes/GlobalChatPage'
import type { GlobalEpoch } from '../../../../apis/community/objects/global/GlobalEpoch'
import type { GlobalLine, GlobalSeq } from '../../../../apis/community/objects/global/GlobalLine'
import type { GlobalSpeechGate } from '../../../../apis/community/objects/global/GlobalSpeechGate'
import type { GlobalFeed } from './GlobalFeed'

export function mergeLines(
  epoch: GlobalEpoch, old: readonly GlobalLine[], fresh: readonly GlobalLine[], nowMs: number
): readonly GlobalLine[] {
  const cutoff = nowMs - 30 * 60_000
  const lines = new Map<GlobalSeq, GlobalLine>()
  for (const line of [...old, ...fresh]) {
    if (line.epoch === epoch && Date.parse(line.at) >= cutoff) lines.set(line.seq, line)
  }
  return [...lines.values()].sort((a, b) => a.seq - b.seq).slice(-200)
}

function trimReported(lines: readonly GlobalLine[], old?: GlobalFeed | null) {
  return new Set(lines.filter(line => old?.reported.has(line.seq)).map(line => line.seq))
}

export function applyGlobalPage(old: GlobalFeed | null, page: GlobalChatPage, nowMs: number): GlobalFeed {
  const previous = old?.epoch === page.epoch ? old : null
  const lines = mergeLines(page.epoch, previous?.lines ?? [], page.lines, nowMs)
  const last = page.lines.at(-1)?.seq
  const after = previous?.after ?? 0
  return {
    epoch: page.epoch, gate: page.gate, lines, reported: trimReported(lines, previous),
    after: last !== undefined && last > after ? last : after
  }
}

export function applyGlobalPost(old: GlobalFeed, line: GlobalLine, nowMs: number): GlobalFeed {
  if (line.epoch !== old.epoch) return old
  const lines = mergeLines(old.epoch, old.lines, [line], nowMs)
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
