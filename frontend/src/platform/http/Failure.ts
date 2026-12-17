import { type CommandError } from '../../apis/system/objects/CommandError'

export type Failure =
  | { kind: 'command'; error: CommandError }
  | {
      kind: 'transport'
      reason: 'request' | 'network' | 'timeout' | 'aborted' | 'response'
      message: string
    }
