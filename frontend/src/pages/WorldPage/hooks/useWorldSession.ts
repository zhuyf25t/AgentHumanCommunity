import { useCallback } from 'react'
import type { AccountId } from '@/apis/identity/objects/AccountId'
import type { Event } from '@/apis/realtime/objects/Event'
import type { WorldSender } from '@/apis/realtime/WorldSender'
import { getSessionVersion, useSession } from '@/app/session/sessionStore'
import { verifySession } from '@/app/session/useLoadSession'
import { useRelaySync } from '@/app/session/useRelaySync'
import { useLoadAsks } from '@/features/agent/useLoadAsks'
import { useConversation } from '@/features/chat/hooks/useConversation'
import type { ConversationController } from '@/features/chat/objects/ConversationController'
import { useSocialSync } from '@/features/social/hooks/useSocialSync'
import { useWorldConnection } from '@/features/world/hooks/useWorldConnection'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { setWorldInfo } from '@/features/world/stores/worldStore'
import { refreshAssets } from '@/platform/art/resources'
import { useNearby } from '../circleStore'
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
