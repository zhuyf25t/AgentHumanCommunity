import { create } from 'zustand'
import type { ConversationId } from '@/objects/chat/ConversationId'
import type { ChatState } from '../../objects/chat/ChatState'
import type { DockView } from '../../objects/chat/DockView'
import type { ThreadHistory } from '../../objects/chat/ThreadHistory'
import { emptyHistory } from '../../functions/chat/history'

function initial(): ChatState {
  return { expanded: false, histories: new Map(), view: 'list', open: null, global: false }
}
const store = create<ChatState>(initial)

export function useChat(): ChatState { return store() }
export function getChatSnap(): ChatState { return store.getState() }

export function setChatExpanded(expanded: boolean): void {
  store.setState({ expanded })
}
export function showDockView(view: DockView): void {
  const closed = { expanded: true, open: null, global: false }
  if (view === 'requests') store.setState({ ...closed, view: 'requests' })
  else store.setState({ ...closed, view })
}
export function setGlobalChat(visible: boolean): void {
  store.setState({ global: visible })
}
export function openThread(id: ConversationId, from: DockView = getChatSnap().view): void {
  store.setState({ expanded: true, view: from === 'contacts' ? from : 'list', open: id, global: false })
}
export function closeThread(id: ConversationId): void {
  if (getChatSnap().open === id) store.setState({ open: null })
}

export function updateHistory(id: ConversationId, change: (old: ThreadHistory) => ThreadHistory): void {
  const { histories } = getChatSnap()
  const next = change(histories.get(id) ?? emptyHistory())
  if (next !== histories.get(id)) store.setState({ histories: new Map(histories).set(id, next) })
}

export function forgetThread(id: ConversationId): void {
  const state = getChatSnap()
  if (!state.histories.has(id) && state.open !== id) return
  const histories = new Map(state.histories)
  histories.delete(id)
  store.setState(state.open === id ? { histories, open: null } : { histories })
}

export function resetChat(): void { store.setState(initial(), true) }
