import { type Actor } from '../../apis/identity/objects/Actor'
import { type Failure } from '../../platform/http/Failure'

export type SessionState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "signedIn"; actor: Actor & { via: "Human" } }
  | { kind: "failed"; failure: Failure }
