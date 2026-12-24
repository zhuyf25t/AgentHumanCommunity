import { useLayoutEffect } from 'react'
import { useBackCloses } from '@/pages/hooks/navigation/useBackCloses'
import { getChatSnap, setChatExpanded } from '@/pages/stores/chat/chatStore'

/** 窄屏的聊天盖住整张地图，「返回」先收起它，不离开校园。 */
export function useBackClosesChat(wide: boolean, covered: boolean): void {
  // 从别的页面回到窄屏的世界，是想看世界。聊天先收着，会话和草稿都在。
  useLayoutEffect(() => { if (!wide) setChatExpanded(false) }, [])
  useBackCloses({
    name: 'chat', covering: covered,
    isOpen: () => getChatSnap().expanded, close: () => setChatExpanded(false)
  })
}
