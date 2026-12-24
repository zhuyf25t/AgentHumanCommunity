// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { StrictMode, useEffect } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getChatSnap, resetChat, setChatExpanded, useChat } from '@/pages/stores/chat/chatStore'
import { useBackClosesChat } from '@/pages/WorldPage/hooks/useBackClosesChat'

let mounts = 0
function World({ wide }: { wide: boolean }) {
  const { expanded } = useChat()
  useBackClosesChat(wide, !wide && expanded)
  useEffect(() => { mounts++ }, [])
  return <p>{expanded ? '聊天' : '地图'}</p>
}
function open(wide = false) {
  const router = createMemoryRouter([{ path: '/', element: <World wide={wide} /> }, { path: '/home', element: <p>主页</p> }],
    { initialEntries: ['/home', '/'] })
  render(<StrictMode><RouterProvider router={router} /></StrictMode>)
  return router
}
const marked = { overlay: 'chat' }

beforeEach(() => {
  // jsdom 的 AbortSignal 不能传给 Node 原生 Request，使用同一运行时的实现。
  vi.stubGlobal('AbortController', transferableAbortController().constructor)
  mounts = 0
})
afterEach(() => { cleanup(); resetChat(); vi.unstubAllGlobals() })

it('窄屏聊天盖住地图时，返回先收起聊天，再按才离开世界，世界页不重建', async () => {
  const router = open()
  const built = mounts
  act(() => setChatExpanded(true))
  await waitFor(() => expect(router.state.location.state).toEqual(marked))
  await act(() => router.navigate(-1))
  await waitFor(() => expect(screen.getByText('地图')).toBeTruthy())
  expect(router.state.location.pathname).toBe('/')
  expect(mounts).toBe(built)
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/home')
})

it('用按钮收起时退掉多记的那一条，反复开合也不堆历史', async () => {
  const router = open()
  for (let i = 0; i < 3; i++) {
    act(() => setChatExpanded(true))
    await waitFor(() => expect(router.state.location.state).toEqual(marked))
    act(() => setChatExpanded(false))
    await waitFor(() => expect(router.state.location.state).toBeNull())
  }
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/home')
})

it('从主页回到窄屏的世界，先看到地图；宽屏的聊天保持原样，也不动历史', async () => {
  setChatExpanded(true)
  open()
  expect(getChatSnap().expanded).toBe(false)
  cleanup()
  setChatExpanded(true)
  const router = open(true)
  expect(getChatSnap().expanded).toBe(true)
  act(() => setChatExpanded(false))
  act(() => setChatExpanded(true))
  expect(router.state.location.state).toBeNull()
})
