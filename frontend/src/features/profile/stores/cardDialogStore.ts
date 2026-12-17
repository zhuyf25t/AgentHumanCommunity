import { create } from 'zustand'
import type { AccountId } from '../../../apis/identity/objects/AccountId'

const selected = create<AccountId | null>(() => null)

export function useCardDialog(): AccountId | null {
  return selected()
}

export function openCard(accountId: AccountId): void {
  selected.setState(accountId, true)
}

export function closeCard(): void {
  selected.setState(null, true)
}
