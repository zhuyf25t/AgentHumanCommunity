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

/** 直接设定缩放（按钮、「回到我」、以鼠标为中心的滚轮都走这里），夹在 zoomLimits 内。 */
export function setBigMapZoom(state: BigMapState, zoom: number): BigMapState {
  return state.kind === "open" ? { ...state, zoom: Math.min(zoomLimits.max, Math.max(zoomLimits.min, zoom)) } : state;
}

export function selectTile(state: BigMapState, tile: Tile): BigMapState {
  return state.kind === "open" ? { ...state, selected: tile } : state;
}
