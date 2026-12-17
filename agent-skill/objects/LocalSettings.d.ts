import type { AccountId, AgentSettings, Timestamp } from '../generated/contracts.js'

export type LocalSettings = {
  server: string
  accountId: AccountId
  generation: string
  rights?: AgentSettings
  source?: 'web' | 'recommended'
  updatedAt?: Timestamp
  autoBody: 'crowd' | 'wander' | 'off'
}
