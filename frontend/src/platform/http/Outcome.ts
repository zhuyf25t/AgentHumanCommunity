import type { Failure } from './Failure'

export type Outcome<T> =
  | { kind: 'succeeded'; result: T }
  | { kind: 'failed'; failure: Failure }
