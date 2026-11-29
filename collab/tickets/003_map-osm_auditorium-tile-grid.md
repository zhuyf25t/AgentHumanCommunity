# 003 · 大礼堂片区：OSM 快照 → 100×75 瓦片网格（M0 初始测试地图）

<!-- 工单由 Claude 编写；Codex 不得修改本文件。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M0 |
| 层-模块 | map-osm |
| 依赖 | 无（与 000 没有文件重叠，可与 000 并行或先后进行） |
| 修订 | r2（2026-11-29）：§4.2 新增优先级 1.5"桥"与地下道路排除；§3 白名单加入 `scripts/map/index.js`。见 `collab/reviews/003_r1.md` |
| 可见性口令 | `CLAUDE-003-R8V2NP`（在回执第一行原样抄写） |

## 1. 目标

仓库里出现一张由真实 OpenStreetMap 数据生成的、清华大学大礼堂片区的 100×75 格地图（1 格 = 2 米），以及一套可重复运行、零第三方依赖的生成与检查脚本。后续工单（`MapLoader`、前端渲染）直接读取它。

## 2. 背景

- 决策 D-008（`collab/shared/decisions.md`）：地图来自 OSM 路网与地物，自绘像素风；1 格 = 2 米；初始测试区是大礼堂片区的真实子区域；数据快照与 ODbL 署名一起入库。
- 世界坐标：`Tile(x, y)`，`x` 向东增加，`y` 向南增加，`(0, 0)` 是西北角。尺寸与骨架里的 M0 占位一致：宽 100、高 75、`tileSize = 16`（像素）。
- 测试地图必须满足：至少一个路口、可行走的道路、障碍物、以及一块足够 3 个玩家围成圈的空地（圈半径 `GameRules.circleRadius = 4.0` 格）。
- 本工单**不改**任何后端、前端代码；`MapMeta` 的 `spawn` 与 `version` 由本工单产出，后续工单再接入。

## 3. 允许修改的文件（白名单）

- `assets/map/osm/m0-auditorium.overpass.ql`（新建：取数用的 Overpass 查询原文）
- `assets/map/osm/m0-auditorium.osm.json`（新建：Overpass 返回的 JSON 原样快照）
- `assets/map/ATTRIBUTION.md`（新建：署名与许可，见 §5.6）
- `assets/map/m0-auditorium.tmj`（新建：生成物）
- `assets/map/terrain-tiles.png`（新建：生成物，占位色块瓦片集）
- `assets/map/m0-auditorium.meta.json`（新建：生成物）
- `scripts/map/osm-to-tmj.mjs`（新建）
- `scripts/map/check-map.mjs`（新建）
- `scripts/map/png.mjs`（新建：最小 PNG 编码器）
- `scripts/map/map.test.mjs`（新建：`node --test`）
- `scripts/map/index.js`（r1 偏离中新建、r2 起列入白名单：只加载 `map.test.mjs`，供 Node 24 的 `node --test scripts/map/` 使用）
- `collab/reports/003_r1.md`、`collab/reports/attachments/003/**`
- `scripts/map/RUNBOOK.md`（新建：怎样重新取数、生成、检查；不写进 `collab/shared/runbook.md`，避免与 000 的白名单重叠）
- `collab/board.md`（只改 003 一行的状态与开始时间）
- `collab/heartbeat/codex.log`（追加）

## 4. 冻结的定义

### 4.1 地物类别（顺序、编号、名字都冻结）

| gid | 名字 `Terrain` | 可行走 | ViewGrid 字符 | 占位颜色 |
|---|---|---|---|---|
| 1 | `Grass` | 是 | `.` | `#8fcf6b` |
| 2 | `Path` | 是 | `.` | `#e8d8a8` |
| 3 | `Road` | 是 | `.` | `#c9c2b2` |
| 4 | `Plaza` | 是 | `.` | `#ded6c4` |
| 5 | `Building` | 否 | `#` | `#b5655a` |
| 6 | `Trees` | 否 | `#` | `#3f8a4a` |
| 7 | `Water` | 否 | `~` | `#5aa7d9` |

没有被任何地物覆盖的格子是 `Grass`。

### 4.2 OSM 标签 → 类别（冲突时按优先级从高到低取第一个命中的）

| 优先级 | OSM 条件 | 类别 | 几何处理 |
|---|---|---|---|
| 1 | `building=*`（任意值）的闭合 way / multipolygon | `Building` | 多边形填充 |
| 1.5 | **桥**（r2 新增）：优先级 3 所列的 `highway` 线中，带 `bridge=*` 且值不是 `no` 的 | 同优先级 3 的 `Path` / `Road` 判定 | 同优先级 3 的缓冲宽度；**高于 `Water` 与 `Trees`**，所以桥面在水上可走 |
| 2 | `natural=water`、`waterway=riverbank`、`water=*` 的面；`waterway=river/stream/canal` 的线 | `Water` | 面填充；线按 4 米宽度 |
| 3 | `highway=footway/path/pedestrian/steps/cycleway/living_street/service/residential/tertiary/secondary/unclassified` 的线 | 宽度 ≥ 6 米的为 `Road`，否则 `Path` | 线按宽度缓冲：`width` 标签（米）优先；否则 footway/path/steps/cycleway 3 米，pedestrian/living_street/service 5 米，其余 7 米 |
| 4 | `highway=pedestrian` 或 `place=square` 或 `area:highway=*` 的面 | `Plaza` | 多边形填充 |
| 5 | `natural=wood`、`landuse=forest`、`natural=tree_row`（线，3 米宽）、`natural=scrub` | `Trees` | 面填充 / 线缓冲 |
| 6 | 其他 | `Grass` | — |

注意优先级 3 高于 5：穿过树林的小路是可走的。单独的 `natural=tree` 节点忽略。带 `tunnel=*`（值不是 `no`）或 `layer` 为负数的 `highway` 线忽略（地下通道不在地面上）。

### 4.3 范围与投影

1. 用 Overpass 查到名为"大礼堂"（`name=大礼堂` 或 `name:zh=大礼堂`）、位于清华大学园区内的建筑，取其外环顶点的平均值为中心 `(lat0, lon0)`。若查不到唯一结果，`BLOCKED` 并附查询结果。
2. 投影（等距圆柱，局部近似，单位米）：`mx = (lon - lon0) * 111320 * cos(lat0)`，`my = (lat0 - lat) * 110540`。
3. 地图覆盖 `mx ∈ [-100, 100)`、`my ∈ [-75, 75)`，即 200 m × 150 m。格子 `(x, y)` 覆盖 `mx ∈ [-100 + 2x, -98 + 2x)`、`my ∈ [-75 + 2y, -73 + 2y)`。
4. 判定一个格子属于某个面/缓冲线：用格子**中心点**判定（点在多边形内 / 点到线段距离 ≤ 宽度/2）。多边形按 even-odd 规则，multipolygon 的 inner 环挖空。
5. 取数范围（bbox）比地图每边多 50 米，以免边缘的路被截断。

### 4.4 出生点 `spawn`

所有可行走格中，满足"以它为圆心、半径 4 格（按格子中心的欧几里得距离 ≤ 4.0）的所有格子都可行走"的格子里，离地图中心 `(50, 37)` 最近者；距离相同取 `y` 小者，再取 `x` 小者。找不到 → 这张地图不合格（A5 失败）。

### 4.5 生成物格式

- `m0-auditorium.tmj`：Tiled 1.10 JSON 地图。`orientation: "orthogonal"`、`width: 100`、`height: 75`、`tilewidth: 16`、`tileheight: 16`、`infinite: false`；一个 tilelayer，`name: "terrain"`，`data` 为长度 7500 的 gid 数组（按行，从西北角开始）；一个 tileset，`firstgid: 1`，`image: "terrain-tiles.png"`，`tilecount: 7`，`columns: 7`，每个 tile 带 `properties`：`terrain`（字符串，§4.1 名字）与 `walkable`（布尔）。地图 `properties` 中写 `version`、`metersPerTile: 2`、`spawnX`、`spawnY`、`attribution`。
- `terrain-tiles.png`：112×16 像素，7 个 16×16 纯色块，按 gid 顺序、§4.1 的颜色。
- `m0-auditorium.meta.json`：与骨架 `MapMeta` 同形：
  ```json
  {"version":"m0-auditorium-<快照日期 YYYYMMDD>","width":100,"height":75,"tileSize":16,"spawn":{"x":<int>,"y":<int>},"attribution":"© OpenStreetMap contributors (ODbL)"}
  ```
  外加同级字段 `"center":{"lat":<lat0>,"lon":<lon0>}`、`"metersPerTile":2`、`"snapshot":"<Overpass 返回中的 osm3s.timestamp_osm_base>"`。
- 生成必须**确定**：同一个快照运行两次，三个生成物逐字节相同（JSON 用两格缩进，键顺序固定）。

## 5. 行为规格

1. `node scripts/map/osm-to-tmj.mjs --fetch`：读取 `.ql`，向 `https://overpass-api.de/api/interpreter` 发 POST，结果原样写入 `osm/m0-auditorium.osm.json`。只有带 `--fetch` 时联网。
2. `node scripts/map/osm-to-tmj.mjs`：只读快照，写出 §4.5 的三个生成物。
3. `node scripts/map/check-map.mjs`：读取 `.tmj` 与 `.meta.json`，打印并检查：
   - 各类别格数与占比；
   - **路口**：至少一个 `Path`/`Road` 格，其上下左右四邻中至少 3 个是 `Path`/`Road`，并且这个格子所在的连通道路区域在三个不同方向上各延伸至少 5 格（报告路口坐标）；
   - **障碍**：`Building` 格数 ≥ 1，且不可行走格占比在 5%–70% 之间；
   - **圈空地**：`spawn` 满足 §4.4；
   - **连通**：从 `spawn` 出发（四邻）可达的可行走格占全部可行走格 ≥ 80%；
   - 打印一张 100×75 的 ASCII 图（§4.1 的字符，`spawn` 用 `@`，路口用 `+`）；
   - 写出预览图 `collab/reports/attachments/003/r1-map-preview.png`：每格 4×4 像素，按 §4.1 颜色，`spawn` 处画一个半径 4 格的白色圆圈轮廓。
   - 任一检查不通过 → 退出码 1。
4. `png.mjs`：只用 Node 内置 `zlib` 与 `Buffer`，导出 `encodePng(width, height, rgba: Uint8Array): Buffer`。
5. `map.test.mjs`（`node --test scripts/map/`）至少覆盖：投影公式的两个已知点；点在多边形内（含 inner 环）；线缓冲宽度边界；优先级冲突（小路穿过树林 → `Path`）；`spawn` 选择规则的平局处理；`encodePng` 输出能被 `zlib.inflateSync` 解回原像素。
6. `ATTRIBUTION.md`：写明数据来源 "© OpenStreetMap contributors"、许可 ODbL 1.0（附 `https://www.openstreetmap.org/copyright`）、快照时间、查询原文所在文件；说明像素绘制是派生作品。

## 6. 禁止事项

- 不加任何 npm 依赖，不建 `package.json`；脚本只用 Node 内置模块（Node ≥ 20）。
- 不手改生成物；不手改快照。
- 不使用清华大学官方地图或任何受版权保护的图片作为数据源。
- 地图不合格时，不要靠调整阈值、手动涂改格子让检查通过：在回执中报告检查输出并 `BLOCKED`，由 Claude 决定是否移动范围。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `node --version` | ≥ 20 | 输出 |
| A2 | `node scripts/map/osm-to-tmj.mjs --fetch` | 退出码 0；快照文件存在；报告大礼堂中心 `(lat0, lon0)` 与命中的 OSM 元素 id | 输出 |
| A3 | `node --test scripts/map/` | 全部通过 | 测试摘要 |
| A4 | `node scripts/map/osm-to-tmj.mjs` 运行两次，分别计算三个生成物的 SHA-256 | 两次完全相同 | 两组哈希 |
| A5 | `node scripts/map/check-map.mjs` | 退出码 0；路口、障碍、圈空地、连通全部通过 | 完整输出存为 `r1-check-map.txt`；`r1-map-preview.png` |
| A6 | 目测预览图 | 能认出大礼堂建筑与其前方的草坪/道路；描述你看到的三处地物与其坐标 | 回执中的文字说明 |

## 8. 回执要求

- 第一行写可见性口令。
- 列出 `m0-auditorium.meta.json` 的完整内容。
- 列出各类别格数、路口坐标、`spawn` 坐标。
- 如果 Overpass 不可用（超时、限流），换用 `https://overpass.kumi.systems/api/interpreter` 重试一次，并在回执中写明实际使用的端点。
