import type {Failure} from '@/system/api/Failure'
import type {ConnectionState} from '@/system/api/realtime/ConnectionState'
import { type Tile } from '@/objects/world/Tile'
import { type AvatarRevision } from '@/objects/world/AvatarRevision'
import { type ZoneId } from '@/objects/world/ZoneId'

export type TravelTarget = Readonly<{ lease?: never } & (
  | {kind:'enter'; zoneId:ZoneId}
  | {kind:'leave'}
  | {kind:'portal'; entrance:Tile}
  | {kind:'teleport'; target:Tile}
)>

// 选择框只保存授权引用和地图版本，不能保存租约或调用实例。
export type TravelSelection = Readonly<{
  grant: Extract<ConnectionState,{role:'Pilot'}>
  expected: AvatarRevision
  target: TravelTarget
}>

export type TravelState =
  | {kind:'idle'}
  | {kind:'submitting'; selection:TravelSelection}
  | {kind:'awaitingWorld'; selection:TravelSelection}
  | {kind:'failed'; selection:TravelSelection; failure:Failure}

