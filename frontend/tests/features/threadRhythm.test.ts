import { expect, it } from 'vitest'
import { MessageSchema, type Message } from '@/apis/chat/objects/messages/Message'
import { continuesTurn, dayDivider } from '@/features/chat/functions/threadRhythm'

const me = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const conversation = '00000000-0000-4000-8000-000000000003'
let seq = 0

function said(at: Date, id = me, via: 'Human' | 'Agent' = 'Human'): Message {
  return MessageSchema.parse({
    author: { kind: 'Player', id, via }, body: '走走', conversation, flags: [], sentAt: at.toISOString(), seq: ++seq
  })
}

it('同一个人短时间内连着说，才省去重复的名字', () => {
  const first = said(new Date(2026, 4, 3, 21, 0, 0))
  const soon = new Date(2026, 4, 3, 21, 1, 0)
  expect(continuesTurn(undefined, first)).toBe(false)
  expect(continuesTurn(first, said(soon))).toBe(true)
  expect(continuesTurn(first, said(soon, other))).toBe(false)
  // 本人与 Agent 的话必须分得清，不能并成一段。
  expect(continuesTurn(first, said(soon, me, 'Agent'))).toBe(false)
  expect(continuesTurn(first, said(new Date(2026, 4, 3, 21, 4, 0)))).toBe(false)
  expect(continuesTurn(said(new Date(2026, 4, 3, 23, 59, 30)), said(new Date(2026, 4, 4, 0, 0, 10)))).toBe(false)
})

it('只在换了日子的地方写日期', () => {
  const now = new Date(2026, 4, 3, 12).getTime()
  const today = said(new Date(2026, 4, 3, 9))
  const yesterday = said(new Date(2026, 4, 2, 23, 59))
  expect(dayDivider(undefined, today, now)).toBeNull()
  expect(dayDivider(undefined, yesterday, now)).toBe('昨天')
  expect(dayDivider(yesterday, today, now)).toBe('今天')
  expect(dayDivider(today, said(new Date(2026, 4, 3, 10)), now)).toBeNull()
  expect(dayDivider(undefined, said(new Date(2026, 3, 20, 8)), now)).toBe('4月20日星期一')
  expect(dayDivider(undefined, said(new Date(2025, 11, 31, 8)), now)).toContain('2025年12月31日')
})
