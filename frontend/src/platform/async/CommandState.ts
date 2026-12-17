import { type Outcome } from '../http/Outcome'

export type CommandState<T> =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | Outcome<T>
