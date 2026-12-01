# 048 · 按格移动、视线视野与点击寻路（后端 + 契约 + 前端最小适配）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5 |
| 层-模块 | be-world（含 realtime、agent、social 的适配）+ ct + fe-world（逻辑层） |
| 依赖 | 无（基于 `main` = `m4` = `b7203d6`） |
| 版本 | v1.1（2026-12-01：回应 r1 BLOCKED，§3 增加三处既有测试与一条适配条款；§7 A6 的解释） |

## 1. 目标

人类与 Agent 都按格移动：WASD 一步一格、点击视野内的格子自动寻路；视野改为半径 10 格的视线视野（建筑与树丛挡视线）；人类画面固定显示 25×15 格并给视野外的格子加雾。

## 2. 背景

- 规则与冻结类型：README **§18.2**（取代 §2.1 的视野、§2.4 的连续移动、§7.4 的 `Pos` / `MoveAllowance` / `StepVerdict`、§7.8 的 `Step` / `Correction(pos)`、§9 的 Step 校验）。决策 D-048、D-049。
- 本工单**只改规则与逻辑层**。世界页的视觉（布局、配色、素材）由 Claude 另做，工单 052 接入；本工单的前端改动应落在会被保留的逻辑层（`functions/`、`hooks/`、`shared/`、`infrastructure/`），对组件只做让它继续工作的最小改动。
- `agent/observe` 在 049 中会被删除；本工单只让它在新规则下继续正确工作（见 §5.6），不要为它做额外设计。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/**`、`backend/src/test/scala/ahc/services/world/**`
- `backend/src/main/scala/ahc/services/realtime/**`、`backend/src/test/scala/ahc/services/realtime/**`
- `backend/src/main/scala/ahc/services/agent/**`、`backend/src/test/scala/ahc/services/agent/**`（只做 §5.6 的适配）
- `backend/src/main/scala/ahc/services/social/**`、`backend/src/test/scala/ahc/services/social/**`（只把位置从 `Pos` 换成 `Tile`，规则不变）
- `backend/src/main/scala/ahc/ContractExport.scala`、`backend/src/main/scala/ahc/Main.scala`（仅在装配需要时）
- `contract/**`（重新导出；新增 `contract/test-vectors/vision.json`）
- `agent-skill/tools.json`（重新导出）
- `frontend/src/generated/**`（重新生成）
- `frontend/src/infrastructure/**`、`frontend/src/shared/**`（**不含** `frontend/src/styles.css`）
- `frontend/src/pages/world/**`
- `frontend/e2e/**`（改写受影响的行走、在场、负载用例）
- `scripts/load/**`（负载脚本若发送 `Step`）
- `collab/reports/048_*`、`collab/reports/attachments/048/**`
- **v1.1 新增**（r1 回执 §6）：
  - `backend/src/test/scala/ahc/shared/JsonConventionsSpec.scala`：样例改用 `Tile`、`Facing`、新的 `AvatarView` / `SelfStatus`；逐字比对的约定本身不变。
  - `backend/src/test/scala/ahc/infrastructure/RateLimitHttpSpec.scala`：WorldApi 测试代理从 `step` 改为 `Walk` 接口，保留真实的轮询计数。
  - `backend/src/test/scala/ahc/ContractToolsSpec.scala`：T10 改为在新的 OpenAPI 上重新取基线哈希；另加对 048 变化的**精确结构断言**（`WorldInfo.rules` 的增删字段、`AvatarView`、`SelfStatus`、`Route`、`Facing`），确保无关契约不漂移。
  - 适配条款：`backend/src/test/**` 中其他**仅因 §4 删除或改形的类型**而无法编译的测试，可以做最小适配（不改被测行为）；回执逐个列出文件与原因。

**不得修改**：`frontend/src/ui/**`、`frontend/src/art/**`、`frontend/src/styles.css`、`frontend/prototype/**`（Claude 的视觉层）；数据库迁移（不新增迁移，见 §5.7）。

## 4. 冻结的类型与签名

README §18.2 的代码块原样实现（`Facing`、`AvatarView`、`Route`、`SelfStatus`、`ClientFrame`、`ServerFrame.Correction(tile)`、`GameRules` 的增删）。另外冻结：

```scala
// world/objects/Vision.scala
object Vision:
  /** 以 from 为中心、欧几里得距离 ≤ radius、视线未被遮挡的格子（含 from 本身）。 */
  def visible(grid: WalkGrid, from: Tile, radius: Int): Set[Tile]      // [FROZEN]
  /** 遮挡视线的地物：Building、Trees。 */
  def blocksSight(t: Terrain): Boolean                                   // [FROZEN]
```

```ts
// frontend/src/shared/map/vision.ts —— 与后端同一算法，同一组测试向量
export function visibleTiles(grid: TerrainGrid, from: { x: number; y: number }, radius: number): Set<string>  // 键为 "x,y"   [FROZEN]
```

**视线算法（两侧必须逐格一致）**：对半径内每个目标格 `t`，从 `from` 的格心到 `t` 的格心做**对称的 Bresenham 直线**（从两端各走一遍，取二者中**任一条**未被遮挡即可见）；直线经过的中间格（不含两端）只要有一个 `blocksSight` 就遮挡。遮挡物本身（终点格）可见。`contract/test-vectors/vision.json` 至少包含：空地、单墙、墙角、树丛后、水面不挡、地图边缘，共 ≥ 8 组 `{grid, from, radius, visible}`；后端 `VisionSpec` 与前端 `vision.test.ts` 都读这份文件。

## 5. 行为规格

### 5.1 服务器模拟行走（人类与 Agent 同一套）

- 角色状态：所在格 `tile`、朝向 `facing`、可选的**进行中一步** `(from, to, arriveAt)`、可选的排队一步、可选的自动路径。
- 一步耗时 `1 / walkSpeedTilesPerSec` 秒（0.25 s）。世界 tick（10 Hz）在 `arriveAt` 到达时把 `tile` 改为 `to`，按格扣 `mpPerTileWalked`（不变：扣到 0 为止，走路永不被 MP 拒绝）。
- `AvatarView.tile` 在一步**完成**时才改变；前端自己从上一格插值到新格。
- 进入一格前检查：可行走、在地图内；**键盘的一步**还要求目标格无人；**路径的一步**允许穿过有人的格子，但最后一格若有人，就停在路径上最后一个空格（产生 `Route` 结束）。

### 5.2 键盘：`ClientFrame.Walk(dir)`

| 情况 | 结果 |
|---|---|
| 当前没有进行中的一步 | 立即开始一步；`facing = dir` |
| 有进行中的一步 | 排队（只保留最后一条）；上一步完成时执行 |
| 目标格不可走 / 有人 / 出界 | 不动；`facing` 改为 `dir`；发 `Correction(tile)` |
| 有自动路径 | 取消路径，`SelfStatus.route = None`，再按上面处理 |
| 发送者不是 Pilot | 忽略（不变） |

限流不变（每连接每秒 ≤ 15 帧）。删除 `MoveAllowance`、`StepVerdict`、`StepRejection`、`Movement` 中的线段校验与对应测试，改写为新规则的测试。

### 5.3 点击：`POST world/move-to {target}`（H A）

1. 目标必须 ∈ `Vision.visible(grid, 当前格, visionRadius)`，可行走，无人 → 否则 `Invalid("target", "not visible" | "blocked" | "occupied")`。
2. 用 A* 在**可见格集合**内寻路（四方向，代价 1），路径长度 ≤ `moveMaxSteps` → 否则 `Invalid("target", "unreachable")`。
3. 成功：替换当前自动路径（进行中的一步先走完），返回 `MoveTicket(steps, arriveAt)`；`SelfStatus.route = Some(Route(target, remaining))`，每走一步发 `Status`。
4. 人类调用要求托管为 `Human` 且角色在世界中；Agent 调用的条件与 M4 相同（闸门、托管为 Agent）。托管不符 → `Forbidden`。

### 5.4 视野

- `Roster` 与 `Gone`：别人所在格 ∈ 我的可见格才下发。每个连接每 100 ms 重新计算（可按「自己或对方换格」缓存）。
- 社交距离判断（搭话 4 格、圈半径、驱赶 3 格）改为格心之间的欧几里得距离，**不要求**视线（规则不变，只是坐标从 `Pos` 变成 `Tile`）。
- `GameRules.visionRadius = 10`，`moveMaxSteps = 40`，`walkSpeedTilesPerSec = 4.0`，经 `world/info` 下发。

### 5.5 前端（逻辑层）

- `usePilotMovement` / `pilot.ts`：按下或按住 WASD / 方向键时发 `Walk(dir)`；本地**先行**：立即开始一格的插值动画（250 ms）；收到 `Correction(tile)` 时回到该格。按住不放时，在本地这一步完成时发下一步。聊天输入框等文本框获得焦点时不处理。
- 点击画布上的格子：按 §5.3 本地预检（可见、可走、无人）后调用 `world/move-to`；失败时在画布上该格闪一下红框（不弹窗）。
- `shared/map/vision.ts`：按 §4 实现，测试向量同后端。
- 相机：画布固定显示 **25 × 15 格**，等比缩放到容器，居中于自己；`WorldRenderer` 把不可见格压暗（黑色 55% 不透明），雾里不画其他角色与圈的名字。
- 小地图滚轮问题：世界页根容器 `overflow: hidden`，`html, body` 在世界页不滚动；大地图浮层的 `wheel` 监听使用 `{ passive: false }` 并 `preventDefault()`。
- 大地图快捷键从「空格」改为 `M`（空格留给将来的互动）；`Esc` 关闭不变。
- 现有组件只做让它们编译、运行的最小改动；不调整布局与样式。

### 5.6 `agent/observe` 的临时适配（049 会删除）

- `players` 改为按可见格过滤；`ViewGrid` 改为以自己为中心 21×21，不可见格画 `?`；`Encounter` 在「对方进入我的可见格」时记录。其余不变。

### 5.7 持久化

不新增迁移。`avatars` 表现有的位置列继续使用：写入时存格坐标；读取时四舍五入到格，若该格不可走则放到出生点。

## 6. 禁止事项

- 不修改 Claude 的视觉层文件（§3）；不改世界页的布局与配色。
- 不新增 §18.2 之外的公开类型；内部类型放在 `world/objects` 内且不进契约。
- 不保留 `Step` 的兼容分支。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0（后端测试、契约导出、生成、类型检查、vitest、构建） | 关键输出 |
| A2 | `sbt "testOnly *VisionSpec"` 与 `npx vitest run src/shared/map/vision.test.ts` | 两侧都通过同一份 `vision.json`（≥ 8 组） | 输出 |
| A3 | 新的世界规则单测（键盘一步、排队、撞墙、撞人、路径穿人、终点被占、路径取消、可见格外点击、不可达、`moveMaxSteps`） | 全部通过 | 测试名列表 |
| A4 | 浏览器：两个人类账号相距 6 格、中间无遮挡 → 互相可见；一人走到建筑背后 → 对方 `Gone`，画面上该区域在雾里 | 符合 | `r1-vision-open.png`、`r1-vision-wall.png` |
| A5 | 浏览器：按住 D 2 秒 | 角色连续走约 8 格，动画连续无回弹；服务器 `Status` 与画面一致 | `r1-hold-walk.png` + 时间戳日志 |
| A6 | 浏览器：点击 12 格外视野内的可达格（v1.1：按 r1 的解释——四向路径 ≥ 12 步、目标欧氏距离 ≤ 10） | ≤ 200 ms 开始移动，沿路径走到；途中按 W 立刻取消 | 日志 + 截图 |
| A7 | 浏览器：点击雾中的格子 | 不移动，该格红框闪烁，无弹窗 | 截图 |
| A8 | 浏览器窗口 1366×768 与 2560×1440 | 都显示 25×15 格；页面没有滚动条；大地图中滚轮只缩放不滚页面 | 两张截图 |
| A9 | 负载：10 名人类玩家各自按住方向键随机走 60 秒（改写 `m2-load`） | `Walk` → `Status` p95 ≤ 150 ms；无误判的 `Correction`（撞墙撞人除外，需分类计数） | 输出 |
| A10 | M1 在场三场景、M3 圈与私聊、M4 托管与 Agent `move-to` 的 e2e（按新规则改写坐标与断言） | 全部通过 | 输出 |

## 8. 回执要求

- 列出删除的类型与端点行为、改写的 e2e 文件及原因。
- 给出 `git diff --stat m4 T`。
- 「疑问与提议」中写下你认为 052 接入视觉层时需要的渲染接口（例如 `WorldRenderer` 需要从 `art/**` 得到什么）。
