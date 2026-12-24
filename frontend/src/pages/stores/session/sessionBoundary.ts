import { clearAsks } from '../agent/askStore'
import { resetChat } from '../chat/chatStore'
import { closeCard } from '../profile/cardDialogStore'
import { clearCards } from '../profile/cardStore'
import { resetSocial } from '../social/socialStore'
import { resetLiveWorld } from '../world/liveWorldStore'
import { onSessionChange, retrySession } from '@/system/session/sessionStore'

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
