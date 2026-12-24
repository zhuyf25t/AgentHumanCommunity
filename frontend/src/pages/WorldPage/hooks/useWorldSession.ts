import { useCallback } from 'react'
import type { AccountId } from '@/objects/identity/AccountId'
import type { Event } from '@/objects/realtime/Event'
import type { WorldSender } from '@/system/api/realtime/WorldSender'
import { getSessionVersion, useSession } from '@/system/session/sessionStore'
import { verifySession } from '@/system/session/useLoadSession'
import { useRelaySync } from '@/pages/hooks/session/useRelaySync'
import { useLoadAsks } from '@/pages/hooks/agent/useLoadAsks'
import { useConversation } from '@/pages/hooks/chat/useConversation'
import type { ConversationController } from '@/pages/hooks/chat/ConversationController'
import { useSocialSync } from '@/pages/hooks/social/useSocialSync'
import { useWorldConnection } from '@/pages/hooks/world/useWorldConnection'
import { useLiveWorldSelect } from '@/pages/stores/world/liveWorldStore'
import { setWorldInfo } from '@/pages/stores/world/worldStore'
import { refreshAssets } from '@/system/art/resources'
import { useNearby } from '../stores/circleStore'
import { useNearbyCircles } from './useNearbyCircles'

function checkAssets() {
  // 加载失败时保留上一次已验证的资源，资源模块下一轮轮询会重试。
  void refreshAssets().catch(() => undefined)
}

export function useWorldSession(feedback: (event: Event) => void): {
  conversation: ConversationController
  refresh: () => void
} & (
  | { accountId: null; send: Extract<WorldSender, { kind: 'observe' }> }
  | { accountId: AccountId; send: WorldSender }
) {
  const session = useSession()
  const accountId = session.kind === 'signedIn' ? session.actor.account.id : null
  const tile = useLiveWorldSelect(live => live.accountId === accountId &&
    live.gate?.presence.scene === live.self?.avatar.scene ? live.self?.avatar.tile ?? null : null)
  const social = useSocialSync(accountId)
  const nearby = useNearbyCircles(accountId, tile)
  const refresh = useCallback(() => { social(); nearby() }, [social, nearby])
  const circles = useNearby()
  const conversation = useConversation(accountId, refresh, 'world', circles)
  const onRelay = useRelaySync(accountId, { social, nearby }, feedback)
  useLoadAsks(accountId)
  const send = useWorldConnection({
    accountId, session: getSessionVersion(), view: 'world', beforeRetry: verifySession,
    onRelay, onCampusChanged: checkAssets,
    onWelcome(info) {
      setWorldInfo(info)
      checkAssets()
      refresh()
      conversation.refreshHistory()
    },
    onPolicy() { void verifySession() }
  })
  return accountId === null
    ? { accountId, conversation, refresh, send: { kind: 'observe' } }
    : { accountId, conversation, refresh, send }
}
