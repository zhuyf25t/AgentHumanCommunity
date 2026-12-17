import type {Failure} from '../../../platform/http/Failure'
import type {ConnectionState} from '../../../apis/realtime/ConnectionState'
import { type Tile } from '../../../apis/world/objects/Tile'
import { type WorldRevision } from '../../../apis/world/objects/WorldRevision'
import { type ZoneId } from '../../../apis/world/objects/campus/ZoneId'

export type TravelTarget = Readonly<{ lease?: never } & (
  | {kind:'enter'; zoneId:ZoneId}
  | {kind:'leave'}
  | {kind:'portal'; entrance:Tile}
  | {kind:'teleport'; target:Tile}
)>

// 选择框只保存授权引用和地图版本，不能保存租约或调用实例。
export type TravelSelection = Readonly<{
  grant: Extract<ConnectionState,{role:'Pilot'}>
  expected: WorldRevision
  target: TravelTarget
}>

export type TravelState =
  | {kind:'idle'}
  | {kind:'submitting'; selection:TravelSelection}
  | {kind:'awaitingWorld'; selection:TravelSelection}
  | {kind:'failed'; selection:TravelSelection; failure:Failure}

