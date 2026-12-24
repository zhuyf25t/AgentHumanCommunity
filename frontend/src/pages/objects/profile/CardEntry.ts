import { type PlayerCard } from '@/objects/profile/PlayerCard'
import { type Failure } from '@/system/api/Failure'

export type CardEntry =
  | { kind: "loading" }
  | { kind: "known"
      card: PlayerCard
      refreshAt: number
      refreshing: boolean }
  | { kind: "unknown"
      failure: Failure
      retryAfter: number }
