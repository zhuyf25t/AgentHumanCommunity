import { type Failure } from '../api/Failure'

export type Resource<T> =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "empty" }
  | { kind: "failed"; failure: Failure }
