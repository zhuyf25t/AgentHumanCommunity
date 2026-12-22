import type { Message } from '../../../apis/chat/objects/messages/Message'

const TURN_MS = 3 * 60_000

function dayStart(ms: number): number {
  return new Date(ms).setHours(0, 0, 0, 0)
}

/** 与上一条同一个人、同一种身份，且隔得不久：算同一口气说的，不再重复名字。 */
export function continuesTurn(previous: Message | undefined, message: Message): boolean {
  const a = previous?.author
  const b = message.author
  if (!previous || a?.kind !== 'Player' || b.kind !== 'Player' || a.id !== b.id || a.via !== b.via) return false
  const from = Date.parse(previous.sentAt)
  const to = Date.parse(message.sentAt)
  return to - from < TURN_MS && dayStart(from) === dayStart(to)
}

/** 日期换了才分隔。第一条若就是今天说的，也不用提醒。 */
export function dayDivider(previous: Message | undefined, message: Message, nowMs: number): string | null {
  const at = Date.parse(message.sentAt)
  const day = dayStart(at)
  if (previous ? dayStart(Date.parse(previous.sentAt)) === day : dayStart(nowMs) === day) return null
  // 夏令时会让一天多或少一小时，取整后再比。
  const ago = Math.round((dayStart(nowMs) - day) / 86_400_000)
  if (ago === 0) return '今天'
  if (ago === 1) return '昨天'
  const sameYear = new Date(at).getFullYear() === new Date(nowMs).getFullYear()
  return new Date(at).toLocaleDateString('zh-CN', {
    ...(sameYear ? {} : { year: 'numeric' }), month: 'long', day: 'numeric', weekday: 'long'
  })
}
