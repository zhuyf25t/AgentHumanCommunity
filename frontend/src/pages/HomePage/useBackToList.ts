import { useLocation } from 'react-router'
import { HomeTargetSchema } from '../../app/navigation/HomeTarget'
import { useBackCloses } from '../../app/navigation/useBackCloses'
import { closeThread, getChatSnap, useChat } from '../../features/chat/chatStore'
import { COLUMNS, useMediaQuery } from '../../platform/browser/useMediaQuery'

/**
 * 窄屏的会话盖住列表，「返回」先回到列表。
 * 从别的页面直接点进来的会话除外：那时返回该回到来处。
 */
export function useBackToList(): void {
  const { open } = useChat()
  const columns = useMediaQuery(COLUMNS)
  const target = HomeTargetSchema.safeParse(useLocation().state)
  const direct = target.success && 'open' in target.data && target.data.open === open
  useBackCloses({
    name: 'thread', covering: !columns && open !== null && !direct,
    isOpen: () => getChatSnap().open === open,
    close: () => { const now = getChatSnap().open; if (now) closeThread(now) }
  })
}
