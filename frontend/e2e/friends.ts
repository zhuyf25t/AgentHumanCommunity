import { expect, type Page } from '@playwright/test'
import type { ConversationId } from '../src/apis/chat/objects/ConversationId'
import { api, submit } from './http'
import { current, navigate, requireValue } from './players'
import { visibleTo } from './world'

export function relations(page: Page) {
  return api(page.context(), { operation: 'GetRelations' })
}

export function history(page: Page, conversation: ConversationId) {
  return api(page.context(), { operation: 'GetHistory', input: { conversation } })
}

export function conversationItem(page: Page, id: ConversationId) {
  return page.locator('[data-testid="conversation-item"][data-conversation="' + id + '"]')
}

export async function home(page: Page, id: ConversationId) {
  await navigate(page, '/home', 'Monitor')
  await conversationItem(page, id).click()
}

export async function send(page: Page, text: string) {
  await page.getByTestId('chat-input').fill(text)
  await submit(page, 'Send', () => page.getByTestId('chat-send').click())
  await expect(page.getByTestId('message-body').filter({ hasText: text })).toHaveCount(1)
}

export async function acquaint(owner: Page, other: Page) {
  await visibleTo(owner, other)
  const to = current(other).self.avatar.accountId
  await owner.getByTestId('acquaint-button').click()
  await owner.getByTestId('acquaint-opening').fill('你好')
  const target = owner.locator('[data-testid="acquaint-target"][data-account="' + to + '"]')
  await submit(owner, 'Acquaint', () => target.getByTestId('acquaint-send').click())
  const prompt = other.locator('[data-testid="invitation-prompt"][data-subject="Acquaint"]')
  await submit(other, 'RespondFriend', () => prompt.getByTestId('invitation-accept').click())
  const friend = requireValue((await relations(owner)).friends.find(f => f.other === to), '未生成临时好友')
  expect(friend.tier.kind).toBe('Temporary')
  expect((await history(other, friend.conversation)).some(m => m.body === '你好')).toBe(true)
  return friend.conversation
}
