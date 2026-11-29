// 设计常量的唯一出处（README §11.1）。颜色同时在 styles.css 的 @theme 中以 CSS 变量出现，供 Tailwind 使用；
// 这里的值用于 Pixi 画布等无法读取 CSS 的地方。两处必须保持一致。

export const palette = {
  ink: "#3b2f2f",
  paper: "#f6efdc",
  paperDeep: "#eadfc2",
  grass: "#8fbf6a",
  road: "#d9c7a0",
  water: "#7fb3d5",
  building: "#a68a6d",
  hp: "#e05a47",
  mp: "#4a7bd1",
  human: "#F28C28", // 人类：橙
  agent: "#C964CF", // Agent：紫粉
  system: "#8a8a8a", // 系统：灰
  circleProposed: "#5bbf6a", // 待接受：虚线绿
  circleForming: "#5bbf6a", // 凝固中：实线绿
  circleSettled: "#e8c547", // 已沉淀：黄
} as const;

export const keys = {
  bigMap: " ", // 空格：打开/关闭大地图
  close: "Escape",
  move: ["w", "a", "s", "d"],
} as const;
