# 013 · 世界页接入实时连接：行走、接管、其他角色、大地图穿越（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | fe-world |
| 依赖 | 010（DONE：`GET /ws`、帧时序、角色与接管、`Step` 裁决、`Roster` / `Gone`、`GateChanged`）；009（DONE：`POST world/teleport` 与 `SelfStatus` 已在契约与生成物中；真实地图）；006（DONE：地形网格、`WorldRenderer`、小地图 / 大地图）；011（DONE：登录态）；002 + 016（DONE：`ServerFrameSchema` / `ClientFrame`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

登录后的世界页真正"活"起来：页面连上 `/ws`；WASD 行走（客户端先行、服务器校验，撞墙被拉回）；镜头跟随自己；画布上画出视野内的其他角色；第二个标签页显示"已在另一个窗口游玩"并可接管；玩家卡片的 MP 与小地图坐标来自服务器；大地图可以确认穿越。

## 2. 背景与已定规则

- README §2.2（单窗口规则）、§2.3（MP 显示向下取整）、§2.4（穿越费用公式）、§7.9（`ConnectionState`、`WorldFrame`）、§9（时序；**客户端没有应用层心跳**；`visibilitychange` 回到前台时若连接已断立即重连）、§11.1（布局、键位、`OccupiedNotice`）、§11.2（渲染管线：store → 纯函数 → `WorldRenderer`）。
- **只在已登录时连接**；未登录时世界页保持现状（静态地图 + 出生点），不尝试连接。
- **重连**：连接断开（非主动关闭）后按 1 s、2 s、4 s、8 s、10 s、10 s… 退避重试；`visibilitychange` 变为可见且未连接 → 立即重试。重连成功后以服务器的 `Welcome` / `Status` 为准。
- **客户端先行的行走**：
  - 按住 W/A/S/D（可同时按两个方向；斜向速度归一化）以 `walkSpeedTilesPerSec` 移动，按帧（`requestAnimationFrame`）推进。
  - 本地先做可行走检查：下一位置所在格不可行走 → 该轴不动（沿墙滑动）。
  - 位置变化后**最多每 100 ms** 发一次 `Step(pos)`（只有 `Pilot` 发送）。
  - 收到 `Correction(pos)` → 立即把本地位置设为 `pos`。收到 `Status(self)` → 更新 MP 等，**不**用其中的位置覆盖正在行走中的本地位置（避免抖动），停止移动 300 ms 后若与服务器位置相差超过 0.5 格则以服务器为准。
  - 焦点在输入框中、或大地图打开、或角色为 `Occupied` 时，WASD 不生效。
- **其他角色**：来自 `Roster`（每 100 ms 全量）；`Gone(id)` 立即移除。人类画为人类橙方块，Agent 画为紫粉方块（`palette.human` / `palette.agent`），与自己一样占一格；自己始终在画布中心。
- **单窗口**：`role = Occupied` 时整页覆盖 `OccupiedNotice`："已在另一个窗口游玩" + "在此接管"按钮（发送 `TakeOver`）。收到 `RoleChanged` 后切换。
- **穿越确认**（大地图）："确认穿越"按钮在以下全部满足时可用：已连接且为 `Pilot`、已选中格、该格可行走、`mp ≥ teleportCost(自己位置, 目标格)`。按钮旁显示"消耗 N MP"（N 向上取整）。点击 → `POST /api/v1/world/teleport`，成功 → 用返回的 `SelfStatus` 更新位置与 MP、关闭大地图；失败 → 大地图内显示文案（`NotEnoughMp` → 蓝不够了；`Invalid` → 这里不能穿越；`Conflict` → 角色不在世界中，请刷新；其他 → 网络或服务器异常）。
- **评审 006_r1 的结构调整**：把 `WorldPage/functions/{tiledMap,terrainPixels,camera}.ts` 及其测试移动到 `src/shared/map/`，所有导入随之更新（`WorldRenderer` 不再依赖页面目录）。

## 3. 允许修改的文件（白名单）

- `frontend/src/infrastructure/wsClient.ts`（新建）
- `frontend/src/infrastructure/pixi/WorldRenderer.ts`（追加 `setAvatars`）
- `frontend/src/infrastructure/contract.ts`（只追加 §4 的再导出）
- `frontend/src/shared/map/**`（新建；由 §2 末条的移动而来）
- `frontend/src/shared/stores/liveWorldStore.ts`（新建）
- `frontend/src/pages/world/WorldPage/**`（`functions/`、`hooks/`、`components/`、`index.tsx`；含移出的三个文件的删除）
- `frontend/e2e/m1-walk.spec.ts`（新建）
- `collab/reports/013_rK.md`、`collab/reports/attachments/013/**`

不得修改：`src/generated/**`、`package*.json`、`playwright.config.ts`、其他 e2e 文件（若因移动文件导致其他 e2e 的导入失效——它们只用 `data-testid`，不应发生；若发生则 `BLOCKED`）、任何后端文件。现有 `data-testid` 全部保持原义。

## 4. 冻结的类型与签名

```ts
// infrastructure/contract.ts 追加（右侧为实际生成名）
export type { SelfStatus, AvatarView, Pos, TeleportRequest } from "../generated/models";
export { /* teleport 请求体 */ as TeleportRequestSchema, /* teleport 响应 */ as SelfStatusSchema } from "../generated/validators";

// shared/stores/liveWorldStore.ts —— 私有 store，只导出 use / get / set（lec05）
export type ConnectionState =
  | { kind: "idle" }                                  // 未登录或页面未要求连接
  | { kind: "connecting"; attempt: number }
  | { kind: "live"; role: TabRole }
  | { kind: "lost"; retryInMs: number };
export type LiveWorld = {
  connection: ConnectionState;
  self: SelfStatus | null;          // 最近一次服务器给出的自己
  localPos: Pos | null;             // 客户端先行的位置（渲染与小地图用它）
  others: ReadonlyMap<string, AvatarView>;   // 键 = accountId
  gate: AgentGate | null;
};

// pages/world/WorldPage/functions/liveReducer.ts —— 纯函数
export function applyServerFrame(state: LiveWorld, frame: ServerFrame): LiveWorld;

// pages/world/WorldPage/functions/pilot.ts —— 纯函数
export type Heading = { up: boolean; down: boolean; left: boolean; right: boolean };
/** 归一化斜向速度、逐轴可行走检查（沿墙滑动）；dt 单位秒。 */
export function advance(pos: Pos, heading: Heading, dtSec: number, rules: GameRules, walkable: (tile: Tile) => boolean): Pos;
export function teleportCost(from: Pos, to: Tile, rules: GameRules): number;   // 与后端 Vitals.teleportCost 同公式
export function retryDelayMs(attempt: number): number;                        // 1000, 2000, 4000, 8000, 10000, 10000…

// infrastructure/wsClient.ts —— 唯一接触 WebSocket 的地方
export type WsHandle = { send(frame: ClientFrame): void; close(): void };
export function openWorldSocket(onFrame: (frame: ServerFrame) => void, onState: (state: ConnectionState) => void): WsHandle;

// infrastructure/pixi/WorldRenderer.ts 追加
setAvatars(avatars: ReadonlyArray<{ pos: Pos; controller: Controller }>): void;
```

- 新增 `data-testid`：`connection-state`（文本：`连接中` / `已连接` / `重连中`，放在世界状态栏）、`nearby-count`（文本：`附近 N 人`）、`occupied-notice`、`take-over`、`teleport-cost`、`teleport-error`；`mp-value` 显示 `floor(mp)/mpMax`；`minimap-coords` 显示自己当前所在格。
- 服务器帧一律先用 `ServerFrameSchema` 校验；校验失败的帧丢弃并在控制台警告一次，不断开。

## 5. 行为规格（单元测试）

| # | 函数 | 期望 |
|---|---|---|
| U1 | `applyServerFrame` | `Welcome` → `live` + role + gate；`Status` → self 与（首次时）localPos；`Roster` → others 被整体替换；`Gone` → 移除；`Correction` → localPos 设为该位置；`RoleChanged` → role；`GateChanged` → gate；`Relay` → 不变 |
| U2 | `advance` | 单向 1 s 走 2.5 格；斜向 1 s 每轴约 1.768 格；前方是墙 → 该轴不动、另一轴照走；dt = 0 不动 |
| U3 | `teleportCost` | 与后端 `Vitals` 用例 V6、V7 相同的输入得到相同结果 |
| U4 | `retryDelayMs` | 0→1000、1→2000、2→4000、3→8000、4→10000、9→10000 |

## 6. 禁止事项

- 不新增依赖；不手改生成物；不发送应用层心跳；不在 `localStorage` 存任何东西。
- `WorldRenderer` 仍然不读 store、不发请求；行走与帧处理逻辑在纯函数里。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 U1–U4 与移动后的原有测试） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端与 `npm run dev`，`npx playwright test e2e/m1-walk.spec.ts`（Chromium，1440×900，账号随机）：<br>① 注册后进入世界：`connection-state = 已连接`，`minimap-coords = (61, 35)`；<br>② 按住 D 2 秒后松开：坐标 x 增加 4–5（±1），刷新页面后服务器给出的格子与刷新前相同（±1）；<br>③ 按住 A 6 秒（向西撞大礼堂）：任何时刻 `minimap-coords` 所在格都可行走（用页面里的地形网格判断），最终 x 停在建筑东侧边缘附近；<br>④ 打开大地图，输入 (51, 59)，`teleport-cost` 显示的值等于 `teleportCost` 的计算值，确认后 `minimap-coords = (51, 59)`，`mp-value` 下降相应的量（±1，回蓝误差）；<br>⑤ 同账号第二个标签页：出现 `occupied-notice`；点击 `take-over` 后第一个标签页出现 `occupied-notice`，第二个标签页按 D 能移动；<br>⑥ 第二个账号在出生点：两个账号的 `nearby-count` 都 ≥ 1 | 全部通过 | 测试输出；`rK-enter.png`、`rK-walking.png`、`rK-wall.png`、`rK-teleport.png`、`rK-tab2-occupied.png`、`rK-tab1-taken.png`、`rK-two-players.png` |
| A5 | 同一环境运行其余全部 e2e | 全部通过 | 测试输出 |
| A6 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件 | 工作区干净 | `status` 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写明 `Status` 与本地位置的协调策略在 ② 中的实际表现（是否出现可见抖动）。
- 浏览器在场的三个后台场景**不在本工单**（014 在去掉反节流参数的有头浏览器中验收）。
