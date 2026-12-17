import { type PlayerCard } from '../../apis/profile/objects/PlayerCard'
import { type Failure } from '../../platform/http/Failure'

export type CardEntry =
  | { kind: "loading" }
  | { kind: "known"
      card: PlayerCard
      refreshAt: number
      refreshing: boolean }
  | { kind: "unknown"
      failure: Failure
      retryAfter: number }
