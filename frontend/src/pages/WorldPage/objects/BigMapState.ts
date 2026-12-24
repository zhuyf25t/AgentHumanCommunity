import { type Tile } from '@/objects/world/Tile'

export type BigMapState =
  | { kind: "closed" }
  | { kind: "open"; zoom: number; selected: Tile | null }
