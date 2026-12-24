import { type Facing } from '@/objects/world/Facing'
import { type WalkSeq } from '@/objects/world/WalkSeq'

// 每次使用重新检查连接、授予与版本。返回的步号只说明已发出。
export type WorldSender = Readonly<
  | {kind: 'observe'}
  | {kind: 'occupied'; takeOver: () => boolean}
  | {kind: 'pilot'; walk: (direction: Facing) => WalkSeq | null; stop: () => WalkSeq | null}
>
