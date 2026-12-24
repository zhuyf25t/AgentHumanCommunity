import { type Actor } from '../../objects/identity/Actor'
import { type Failure } from '../api/Failure'

export type SessionState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "signedIn"; actor: Actor & { via: "Human" } }
  | { kind: "failed"; failure: Failure }
