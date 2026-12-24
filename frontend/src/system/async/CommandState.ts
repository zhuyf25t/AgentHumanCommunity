import { type Outcome } from '../api/Outcome'

export type CommandState<T> =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | Outcome<T>
