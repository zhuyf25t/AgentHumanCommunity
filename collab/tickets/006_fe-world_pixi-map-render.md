# 006 · 前端画出大礼堂地图：Pixi 世界画布 + 真实地形小地图 / 大地图 + 人类模式 HUD

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | fe-world |
| 依赖 | 003（DONE：`assets/map/m0-auditorium.tmj`、7 类地形与颜色 §4.1）；000（DONE：`WorldInfo` / `MapMeta` / `Tile` 的生成类型与 zod、`contract.ts`、世界页骨架、`e2e/m0-world.spec.ts`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

世界页画出真实的大礼堂片区地图：中间的 Pixi 画布按地形着色、角色标记居中；右上角小地图与大地图显示同一张地图的真实地形缩略图；人类模式的玩家卡片只显示"不可攻击"，不再画血条。M1 中角色位置仍取 `WorldInfo.map.spawn`（WebSocket 与行走在 013）。

## 2. 背景与已定规则

- README §11.1（布局、小地图与大地图）、§11.2（渲染管线：纯函数 → `WorldRenderer` 唯一命令式边缘）、§11.3（**地图文件在构建时打包进前端，以 `MapMeta.version` 核对一致**）、§2.3（人类模式只显示"不可攻击"）、决策 D-013。
- **地形颜色唯一出处**：工单 003 §4.1 的 7 色。`shared/theme.ts` 新增 `terrainPalette`，删除旧的 `grass` / `road` / `water` / `building` 四个键；`styles.css` 中对应的四个 CSS 变量一并删除。
- 解析规则与后端 `MapLoader`（工单 004 §5）一致：前后端读同一个文件、用同一套校验，任何一侧不接受的文件另一侧也不接受。
- **版本核对**：地图文件属性 `version` 必须等于 `WorldInfo.map.version`，且宽高一致；否则世界画布显示错误文本（`data-testid="map-error"`），HUD、小地图坐标、大地图坐标输入照常工作，只是不画地形。当前后端的 `world/info` 仍返回占位版本 `m0-placeholder`（009 才接入真实地图），所以**接真实后端时世界页会显示版本不一致**——这是预期行为，A7 验证它。

## 3. 允许修改的文件（白名单）

- `frontend/vite.config.ts`（只加：别名 `@assets` → `../assets`；`server.fs.allow` 允许仓库根目录）
- `frontend/src/infrastructure/mapAsset.ts`（新建：唯一引用地图文件路径的地方，`import text from "@assets/map/m0-auditorium.tmj?raw"`）
- `frontend/src/infrastructure/pixi/WorldRenderer.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/tiledMap.ts`、`tiledMap.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/terrainPixels.ts`、`terrainPixels.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/camera.ts`、`camera.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/hooks/useTerrainGrid.ts`（新建）
- `frontend/src/pages/world/WorldPage/components/WorldViewport.tsx`、`MinimapCorner.tsx`、`BigMapOverlay.tsx`、`PlayerCardHud.tsx`（修改）
- `frontend/src/pages/world/WorldPage/index.tsx`（修改）
- `frontend/src/shared/theme.ts`、`frontend/src/styles.css`（修改，见 §2）
- `frontend/e2e/m1-map.spec.ts`（新建）
- `collab/reports/006_rK.md`、`collab/reports/attachments/006/**`

**不得修改**（属于 002 或已 DONE 的 000）：`frontend/package.json`、`package-lock.json`、`src/infrastructure/contract.ts`、`src/generated/**`、`scripts/gen-ws.mjs`、`e2e/m0-world.spec.ts`、`playwright.config.ts`。不新增 npm 依赖（`pixi.js` 已在依赖中）。

## 4. 冻结的类型与签名

```ts
// functions/tiledMap.ts
export type Terrain = "Grass" | "Path" | "Road" | "Plaza" | "Building" | "Trees" | "Water";   // [FROZEN] 与后端 Terrain 同名
export const walkableTerrain: Readonly<Record<Terrain, boolean>>;                              // [FROZEN]

export type TerrainGrid = {                                                                    // [FROZEN]
  version: string; width: number; height: number; tileSize: number;
  spawn: { x: number; y: number };
  cells: readonly Terrain[];        // 按行，(0,0) 为西北角
};

export type TiledMapResult =                                                                   // [FROZEN]
  | { kind: "ok"; grid: TerrainGrid }
  | { kind: "invalid"; reason: string };

export function parseTerrainGrid(text: string): TiledMapResult;                                 // [FROZEN] 校验同工单 004 §5 的 7 条
export function terrainAt(grid: TerrainGrid, tile: { x: number; y: number }): Terrain | null;  // [FROZEN] 地图外 → null
/** 与服务器的 MapMeta 核对：version、width、height、tileSize 都相同才返回 null，否则返回说明。 */
export function mismatchWith(grid: TerrainGrid, meta: MapMeta): string | null;                // [FROZEN]

// functions/terrainPixels.ts
/** 每格 1 像素的 RGBA（width × height × 4），颜色取 theme.terrainPalette。 */
export function terrainPixels(grid: TerrainGrid): Uint8ClampedArray;                          // [FROZEN]

// functions/camera.ts
/** 让连续坐标 center（单位：格）落在视口中心时，地图左上角在视口中的像素位置。 */
export function cameraOrigin(center: { x: number; y: number }, viewport: { width: number; height: number },
                             tilePx: number): { x: number; y: number };                         // [FROZEN]

// shared/theme.ts
export const terrainPalette: Readonly<Record<Terrain, string>>;                                 // [FROZEN] 003 §4.1 的 7 色

// infrastructure/pixi/WorldRenderer.ts —— 唯一的命令式渲染边缘，不读 store、不发请求
export class WorldRenderer {                                                                    // [FROZEN]
  static create(host: HTMLElement): Promise<WorldRenderer>;
  setTerrain(grid: TerrainGrid): void;              // 用 terrainPixels 生成纹理，最近邻缩放到 tileSize × 3 像素/格
  setCamera(center: { x: number; y: number }): void;
  destroy(): void;
}
```

- 世界画布每格 `tileSize × 3` = 48 像素（README §2.1"渲染放大 3 倍"）。角色标记是 1 格大小的人类橙色方块（`palette.human`），固定在视口中心。
- 小地图与大地图用 2D `<canvas>`（每格 1 像素，CSS `image-rendering: pixelated` 放大），新增 `data-testid="minimap-canvas"` 与 `data-testid="big-map-canvas"`；**原有的全部 `data-testid` 与行为保持不变**（`e2e/m0-world.spec.ts` 必须不改动就通过）。
- `PlayerCardHud` 人类模式：去掉 HP 进度条，那一行只显示 `HP 不可攻击`（新增 `data-testid="hp-immune"`）。

## 5. 行为规格

| # | 场景 | 期望 |
|---|---|---|
| B1 | `parseTerrainGrid(真实 .tmj 文本)` | `ok`；version `m0-auditorium-20261129`、100×75、tileSize 16、spawn (61,35)；各类别格数 = Grass 2992、Path 1372、Road 0、Plaza 232、Building 1187、Trees 1186、Water 531；`terrainAt((50,37)) = "Building"`、`terrainAt((61,35)) = "Grass"`、`terrainAt((100,0)) = null` |
| B2 | 7 种非法输入（与工单 004 §5 一一对应） | 各返回 `invalid`，原因互不相同 |
| B3 | `mismatchWith` | 版本或尺寸任一不同 → 说明文本；全同 → `null` |
| B4 | `terrainPixels` | 长度 100×75×4；(50,37) 的像素 = `#b5655a`，(61,35) = `#8fcf6b`，alpha 全为 255 |
| B5 | `cameraOrigin({x:61.5,y:35.5}, {width:1440,height:900}, 48)` | `{ x: 720 − 61.5×48, y: 450 − 35.5×48 }` |
| B6 | 世界页 + 版本一致的 `WorldInfo` | 画布画出地形，角色居中；小地图与大地图画出地形；无 `map-error` |
| B7 | 世界页 + 版本不一致的 `WorldInfo` | 显示 `map-error`（含两边的版本号）；不画地形；HUD、小地图坐标、大地图坐标输入照常 |

## 6. 禁止事项

- 不新增 npm 依赖；不改 §3 列出的"不得修改"文件。
- `WorldRenderer` 不读 store、不发请求；解析、取色、相机计算全部在纯函数里。
- 不在组件中硬编码地形颜色或地图路径（颜色只来自 `terrainPalette`，路径只在 `mapAsset.ts`）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 退出码 0，依赖与锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck` | 0 错误 | 输出 |
| A3 | `npm test` | 全部通过（含 B1–B5 的新用例与已有用例） | 测试摘要与用例名 |
| A4 | `npm run build` | 退出码 0；产物中包含地图文本（构建日志或 `dist` 中可检索到 `m0-auditorium-20261129`） | 输出摘要 |
| A5 | `npx playwright test e2e/m1-map.spec.ts`：用 `page.route` 把 `/api/v1/world/info` 替换为 `{ map: <真实 meta：version m0-auditorium-20261129、100×75、tileSize 16、spawn (61,35)、attribution>, rules: <后端 GameRules.default 的真实 JSON> }`，1440×900 | 无 `map-error`；`hp-immune` 可见且页面中没有 HP 进度条；`minimap-canvas` 中 (50,37) 与 (61,35) 两格的像素颜色分别为 `#b5655a`、`#8fcf6b`（用 `getImageData` 读取）；`minimap-coords` 显示 `(61, 35)`；空格打开大地图后 `big-map-canvas` 同样两格颜色正确 | 测试输出；`rK-map-world.png`（整页）、`rK-map-bigmap.png` |
| A6 | 同一 spec 的第二个用例：版本不一致（`version: "other"`） | 出现 `map-error`，文本包含 `other` 与 `m0-auditorium-20261129`；`minimap-coords` 仍显示 spawn | 测试输出；`rK-map-mismatch.png` |
| A7 | 启动真实后端（`sbt run`）与 `npm run dev`，运行未修改的 `npx playwright test e2e/m0-world.spec.ts` | 通过（后端仍是占位版本，世界画布显示 `map-error`，其余断言不受影响） | 测试输出 |
| A8 | A7 会覆盖 `collab/reports/attachments/000/` 下的两张截图：把它们复制为 `collab/reports/attachments/006/rK-m0-regression-*.png`，再 `git restore collab/reports/attachments/000` | 回执中的 `git status --porcelain` 为空 | `status` 输出 |

## 8. 回执要求

- 回执头部写明受测提交 T（完整 SHA）与干净工作区证明。
- 写明 Pixi 版本、浏览器版本与是否有头模式。
- 说明 `WorldRenderer` 如何保证最近邻缩放（像素不模糊）。
