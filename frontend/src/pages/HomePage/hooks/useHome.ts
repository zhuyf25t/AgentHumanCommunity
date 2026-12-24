import { useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import type { AccountId } from '@/objects/identity/AccountId'
import { HomeTargetSchema } from '../../objects/navigation/HomeTarget'
import { getSessionVersion } from '@/system/session/sessionStore'
import { verifySession } from '@/system/session/useLoadSession'
import { useRelaySync } from '../../hooks/session/useRelaySync'
import { useLoadAsks } from '../../hooks/agent/useLoadAsks'
import { openThread, setChatExpanded, setGlobalChat, showDockView, useChat } from '../../stores/chat/chatStore'
import { useConversation } from '../../hooks/chat/useConversation'
import { useSocialSync } from '../../hooks/social/useSocialSync'
import { useLoadWorldInfo } from '../../hooks/world/useLoadWorldInfo'
import { useWorldConnection } from '../../hooks/world/useWorldConnection'
import { setWorldInfo } from '../../stores/world/worldStore'
import { refreshAssets } from '@/system/art/resources'
import { useBackToList } from './useBackToList'

export function useHome(me: AccountId) {
  useLoadWorldInfo()
  useLoadAsks(me)
  const refresh = useSocialSync(me)
  const onRelay = useRelaySync(me, { social: refresh })
  const { view } = useChat()
  const conversation = useConversation(me, refresh, 'home')
  const connected = useRef(false)
  useWorldConnection({
    accountId: me, session: getSessionVersion(), view: 'home', beforeRetry: verifySession, onRelay,
    onPolicy: () => { void verifySession() },
    onCampusChanged: () => { void refreshAssets().catch(() => undefined) },
    onWelcome: info => {
      setWorldInfo(info)
      void refreshAssets().catch(() => undefined)
      if (connected.current) {
        refresh()
        conversation.refreshHistory()
      }
      connected.current = true
    }
  })

  const location = useLocation()
  // 每条位置只照办一次。从会话退回来时不重复跳转，刚切好的页签不会变回去。
  const handled = useRef(new Set<string>())
  useLayoutEffect(() => {
    if (handled.current.has(location.key)) return
    handled.current.add(location.key)
    setGlobalChat(false)
    setChatExpanded(true)
    const target = HomeTargetSchema.safeParse(location.state)
    if (!target.success) return
    if ('open' in target.data) openThread(target.data.open, 'list')
    else showDockView(target.data.view)
  }, [location])
  useBackToList()
  return { view, conversation, refresh }
}
