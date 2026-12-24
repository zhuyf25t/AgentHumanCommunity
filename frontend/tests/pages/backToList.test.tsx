// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConversationIdSchema } from '@/objects/chat/ConversationId'
import { closeThread, getChatSnap, openThread, resetChat } from '@/pages/stores/chat/chatStore'
import { useBackToList } from '@/pages/HomePage/hooks/useBackToList'

const first = ConversationIdSchema.parse('00000000-0000-4000-8000-000000000001')
const second = ConversationIdSchema.parse('00000000-0000-4000-8000-000000000002')
const marked = { overlay: 'thread' }

function Home() { useBackToList(); return null }
function open(state: unknown = null) {
  const router = createMemoryRouter([{ path: '/', element: null }, { path: '/home', element: <Home /> }],
    { initialEntries: ['/', { pathname: '/home', state }] })
  render(<StrictMode><RouterProvider router={router} /></StrictMode>)
  return router
}

beforeEach(() => {
  // jsdom 的 AbortSignal 不能传给 Node 原生 Request，使用同一运行时的实现。
  vi.stubGlobal('AbortController', transferableAbortController().constructor)
})
afterEach(() => { cleanup(); resetChat(); vi.unstubAllGlobals() })

it('窄屏点开会话后，返回先回到列表，再按才离开；中途换会话不多记', async () => {
  const router = open()
  act(() => openThread(first))
  await waitFor(() => expect(router.state.location.state).toEqual(marked))
  act(() => openThread(second))
  await act(() => router.navigate(-1))
  await waitFor(() => expect(getChatSnap().open).toBeNull())
  expect(router.state.location.pathname).toBe('/home')
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/')
})

it('用页内的返回按钮时退掉多记的那一条', async () => {
  const router = open()
  for (const id of [first, second]) {
    act(() => openThread(id))
    await waitFor(() => expect(router.state.location.state).toEqual(marked))
    act(() => closeThread(id))
    await waitFor(() => expect(router.state.location.state).toBeNull())
  }
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/')
})

it('从别的页面直接点进来的会话，返回就回到来处', async () => {
  openThread(first)
  const router = open({ open: first })
  await act(async () => {})
  expect(router.state.location.state).toEqual({ open: first })
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/')
})

it('宽屏列表和会话并排，不动历史', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const router = open()
  act(() => openThread(first))
  await act(async () => {})
  expect(router.state.location.state).toBeNull()
})
