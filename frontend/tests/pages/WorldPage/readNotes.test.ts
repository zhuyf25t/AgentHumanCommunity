// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { countRead, markRead } from '@/pages/WorldPage/functions/map/readNotes'

const me = AccountIdSchema.parse('00000000-0000-4000-8000-000000000001')
const other = AccountIdSchema.parse('00000000-0000-4000-8000-000000000002')
const stage = SceneIdSchema.parse('stage'), foyer = SceneIdSchema.parse('foyer')
const texts = ['琴盖合着。', '幕布垂到地上。', '灯架上积了灰。']

beforeEach(() => localStorage.clear())

it('counts the note being read, then remembers it for this account and scene only', () => {
  expect(countRead(me, stage, texts, '琴盖合着。')).toBe(1)
  markRead(me, stage, '琴盖合着。')
  markRead(me, stage, '琴盖合着。')
  expect(countRead(me, stage, texts, '幕布垂到地上。')).toBe(2)
  expect(countRead(other, stage, texts, '幕布垂到地上。')).toBe(1)
  expect(countRead(me, foyer, texts, '幕布垂到地上。')).toBe(1)
})

it('treats a rewritten note as unread, and survives damaged storage', () => {
  markRead(me, stage, '琴盖合着。')
  expect(countRead(me, stage, ['琴盖打开了。', '幕布垂到地上。'], '幕布垂到地上。')).toBe(1)
  localStorage.setItem('ahc-read-notes:' + me, '{"stage":3,"foyer":["x"')
  expect(countRead(me, stage, texts, '琴盖合着。')).toBe(1)
  markRead(me, stage, '琴盖合着。')
  expect(countRead(me, stage, texts, '幕布垂到地上。')).toBe(2)
})
