// 大地图浮层的状态机（README §7.9）与纯转换函数。小地图常驻右上角，没有自己的状态。
import type { Tile } from "@/infrastructure/contract";
import { nextZoom, zoomLimits } from "./mapProjection";

export type BigMapState =
  | { kind: "closed" }
  | { kind: "open"; zoom: number; selected: Tile | null };

export const closedBigMap: BigMapState = { kind: "closed" };

export function toggleBigMap(state: BigMapState): BigMapState {
  return state.kind === "closed" ? { kind: "open", zoom: zoomLimits.min, selected: null } : closedBigMap;
}

export function zoomBigMap(state: BigMapState, wheelDeltaY: number): BigMapState {
  return state.kind === "open" ? { ...state, zoom: nextZoom(state.zoom, wheelDeltaY) } : state;
}

export function selectTile(state: BigMapState, tile: Tile): BigMapState {
  return state.kind === "open" ? { ...state, selected: tile } : state;
}
