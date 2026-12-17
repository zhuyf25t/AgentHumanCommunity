import { clearAsks } from '../../features/agent/askStore'
import { resetChat } from '../../features/chat/chatStore'
import { closeCard } from '../../features/profile/stores/cardDialogStore'
import { clearCards } from '../../features/profile/stores/cardStore'
import { resetSocial } from '../../features/social/socialStore'
import { resetLiveWorld } from '../../features/world/stores/liveWorldStore'
import { onSessionChange, retrySession } from './sessionStore'

function clearPrivateData(): void {
  resetLiveWorld()
  resetChat()
  resetSocial()
  clearAsks()
  clearCards()
  closeCard()
  // The pairing store subscribes separately so this module never imports a settings page.
}

export function installSessionBoundary(): () => void {
  let channel: BroadcastChannel | undefined
  try {
    channel = new BroadcastChannel('ahc-session')
    channel.onmessage = event => {
      if (event.data === 'changed') retrySession()
    }
  } catch {
    // Visibility changes and socket retries also check GetMe in restricted browser contexts.
  }
  const stop = onSessionChange((next, previous, source) => {
    if (previous.kind === 'signedIn' && (source === 'action' || next.kind !== 'signedIn' ||
        next.actor.account.id !== previous.actor.account.id)) clearPrivateData()
    if (source === 'action') channel?.postMessage('changed')
  })
  return () => {
    stop()
    if (channel) channel.onmessage = null
    channel?.close()
  }
}
