import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { getChatSnap, setChatExpanded } from '@/features/chat/chatStore'

const mark = { overlay: 'chat' }

function isMarked(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'overlay' in state && state.overlay === mark.overlay
}

/**
 * 窄屏的聊天盖住整张地图，手机上的「返回」应当先收起它，而不是离开校园。
 * 盖住时在浏览历史里多记一条同地址的位置，收起时再退掉，世界页始终没有卸载。
 */
export function useBackClosesChat(wide: boolean, covered: boolean): void {
  const { pathname, state } = useLocation()
  const navigate = useNavigate()
  const marked = isMarked(state)
  const last = useRef({ covered: false, marked })
  // 从别的页面回到窄屏的世界，是想看世界。聊天先收着，会话和草稿都在。
  useLayoutEffect(() => { if (!wide) setChatExpanded(false) }, [])
  useEffect(() => {
    if (covered && !getChatSnap().expanded) return
    const before = last.current
    last.current = { covered, marked }
    if (covered && !marked) {
      if (before.covered && before.marked) setChatExpanded(false)
      else if (!before.covered) void navigate(pathname, { state: mark })
    } else if (!covered && marked && before.covered) void navigate(-1)
  }, [covered, marked, navigate, pathname])
}
