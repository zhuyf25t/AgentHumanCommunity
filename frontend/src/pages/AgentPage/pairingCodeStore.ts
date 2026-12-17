import { useStore } from "zustand"
import { createStore } from "zustand/vanilla"
import type { AccountId } from "../../apis/identity/objects/AccountId"
import type { PairingCodeIssued } from "../../apis/identity/objects/apiTypes/PairingCodeIssued"
import { getSessionVersion, isAccount, onSessionChange } from "../../app/session/sessionStore"
import type { PairingTicket } from "./objects/PairingTicket"

// Page navigation preserves this one ticket. Keep it out of persisted and devtools stores.
const store = createStore<PairingTicket | null>(() => null)
let issuance = 0
let timer: number | undefined
let unsubscribe: (() => void) | undefined

export function pairingGeneration(): number {
  return issuance
}

export function usePairingCode(owner: AccountId): PairingTicket | null {
  return useStore(store, ticket => ticket?.owner === owner ? ticket : null)
}

export function getPairingCode(owner: AccountId): PairingTicket | null {
  const ticket = store.getState()
  return ticket?.owner === owner ? ticket : null
}

export function rememberPairingCode(owner: AccountId, issued: PairingCodeIssued, wasPaired: boolean): void {
  const version = getSessionVersion()
  if (!isAccount(owner, version)) return
  clearPairingCode()
  issuance++
  unsubscribe = onSessionChange(() => {
    if (!isAccount(owner, version)) clearPairingCode()
  })
  window.addEventListener("pagehide", clearPairingCode)
  const remaining = Date.parse(issued.expiresAt) - Date.now()
  if (remaining <= 0) {
    store.setState({ kind: "expired", owner }, true)
    return
  }
  timer = window.setTimeout(() => expirePairingCode(owner, issued), remaining)
  store.setState({ kind: "issued", owner, issued, wasPaired }, true)
}

export function expirePairingCode(owner: AccountId, issued: PairingCodeIssued): void {
  const ticket = getPairingCode(owner)
  if (ticket?.kind !== "issued" || ticket.issued !== issued) return
  window.clearTimeout(timer)
  timer = undefined
  // Replace, don't merge. An expired record must no longer contain the prior code.
  store.setState({ kind: "expired", owner }, true)
}

export function clearPairingCode(): void {
  window.clearTimeout(timer)
  timer = undefined
  unsubscribe?.()
  unsubscribe = undefined
  window.removeEventListener("pagehide", clearPairingCode)
  store.setState(null, true)
}
