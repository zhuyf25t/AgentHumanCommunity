import type { Terrain } from "@/pages/world/WorldPage/functions/tiledMap";

// 界面颜色与 styles.css 的 @theme 保持一致，供 Pixi 等画布使用。
export const palette = {
  ink: "#3b2f2f",
  paper: "#f6efdc",
  paperDeep: "#eadfc2",
  hp: "#e05a47",
  mp: "#4a7bd1",
  human: "#F28C28", // 人类：橙
  agent: "#C964CF", // Agent：紫粉
  system: "#8a8a8a", // 系统：灰
  circleProposed: "#5bbf6a", // 待接受：虚线绿
  circleForming: "#5bbf6a", // 凝固中：实线绿
  circleSettled: "#e8c547", // 已沉淀：黄
} as const;

// 工单 003 §4.1 的地形颜色，供世界画布、小地图和大地图共用。
export const terrainPalette: Readonly<Record<Terrain, string>> = {
  Grass: "#8fcf6b",
  Path: "#e8d8a8",
  Road: "#c9c2b2",
  Plaza: "#ded6c4",
  Building: "#b5655a",
  Trees: "#3f8a4a",
  Water: "#5aa7d9",
};

export const keys = {
  bigMap: " ", // 空格：打开/关闭大地图
  close: "Escape",
  move: ["w", "a", "s", "d"],
} as const;
