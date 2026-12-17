import { type Tile } from '../../../apis/world/objects/Tile'

export type BigMapState =
  | { kind: "closed" }
  | { kind: "open"; zoom: number; selected: Tile | null }
