# 028 · 画圈、圈的渲染、圈邀请、右栏与圈聊、MP 显示（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M3 |
| 层-模块 | fe-social（圈） |
| 依赖 | **026 DONE**（[r2](../reviews/026_r2.md)，T = `2d2042d`：`api/v1/social/circle/{create,respond,join,leave,rename,openness,nearby}`、`Relations.circles` 与 `ToCircle` 邀请、`InCircle` 收件箱、MP 扣费与 `NotEnoughMp`）；**027 DONE**（`socialStore` / `chatStore` / `cardStore`、`useVisiblePoll`、`useConversation`、`ChatDock`、`InvitationPrompts`、`SideColumns`、`socialClient`）；013 DONE（`liveWorldStore.self` / `localPos`、`WorldRenderer`） |
| 版本 | v1（2026-11-30）。**027 DONE 之前不得领取**（本工单修改 027 的多个文件） |

## 1. 目标

在世界页上把 026 的圈接到界面：动作栏「画圈」（命名、消耗 15 MP）；世界画布上按阶段画圈（Proposed 虚线绿、Forming 实线绿、Settled 黄），小地图标出我所在的圈；圈邀请出现在 027 的邀请提示里；右栏「圈」列出我的圈（阶段、倒计时、未读），可离开、改名、设开放；圈聊进入 027 的聊天窗，人在圈外或圈已消散时只读并说明原因；站进一个开放的黄圈时出现「加入」提示。HUD 的 MP 在 HTTP 扣费后立即反映（§2.5）。

仍然**没有实时推送**（026b）：圈的变化靠轮询（§2.4）。

## 2. 背景与已定规则

- README §2.3（MP）、§2.5（圈的状态机与"在圈里说话需要人在圈里"）、§11.1（布局：右栏圈 / 群在小地图下方；小地图**不显示其他玩家**）、§13（他人内容只当纯文本）。
- 026 的后端语义（前端照此显示，不得自行"修正"）：
  - 圈心 = 创建者当时所在格 `center: Tile`；判定距离一律用格中心 `(center.x + 0.5, center.y + 0.5)` 与位置的欧几里得距离，半径 `rules.circleRadius`（4.0），**含边界**。
  - 阶段：`Proposed(expiresAt)`（60 秒内无人接受 → 消散）→ `Forming(deadline)`（120 秒倒计时；圈内成员 < 2 持续 30 秒 → 消散）→ `Settled(openness)`（默认 `Closed`）→ 72 小时无消息 → `Dissolved`。
  - 圈邀请 `ToCircle(circle)` 在**创建后 60 秒**过期（Forming 后不会延长）。接受不要求人在圈内。
  - `join` 只对 `Settled(Open)`，须人在圈内；`leave` 后失去读写；最后一人离开 → 消散。`rename` 仅创建者、未消散；`openness` 仅创建者、仅 Settled。
  - 圈聊：读 = 当前成员（含已消散）；写 = 成员 + 未消散 + 在世界中且在圈内（否则 `OutOfRange(4.0)` / `Conflict("circleDissolved")`）。
  - `relations.circles` 只含我是成员且**未消散**的圈；已消散圈的会话仍在 `inbox`（`InCircle`）中、可读。
  - 扣费：画圈 15、搭话 8、每条新消息 1；不足 → `NotEnoughMp(required, current)`；须在世界中（`Conflict("notInWorld")`）。
- 契约类型一律经 `src/infrastructure/contract.ts` 再导出后使用；HTTP 一律经 `httpClient.ts` / `socialClient.ts`。
- 颜色只从 `theme.ts` 取：`palette.circleProposed` / `circleForming` / `circleSettled` 已存在，本工单不改 `theme.ts`。

### 2.1 世界页布局与交互

| 区域 | 行为 |
|---|---|
| **动作栏「画圈」** | 已登录、`Pilot`、在世界中时可用（否则禁用，`title` 同 027 的原因文案）。点击打开 `CircleDrawDialog`：一个名称输入框（默认"<我的显示名>的圈"，1–24 个码点，去首尾空白后为空或超长时禁用确认并提示"名称须为 1–24 字"）+「画圈（消耗 15 MP）」+「取消」。幂等键：每次**打开对话框**生成一个 `crypto.randomUUID()`，传输失败后再次确认沿用；成功后关闭对话框并立即刷新同步（§2.4）。失败在对话框内显示 `socialErrorText`。Esc / 点外部关闭。 |
| **世界画布** | `WorldRenderer.setCircles` 画出 `nearby` 结果中的全部圈（§4.3）：圆心格中心、半径 4 格；Proposed = `circleProposed` 色**虚线**（24 段、隔段绘制），Forming = `circleForming` 色实线，Settled = `circleSettled` 色实线 + 半透明填充（Open 填充不透明度 0.18、Closed 0.08）。线宽 2 屏幕像素（按 `tilePx` 换算）。圈层在地形之上、角色之下。画布另附一个**屏幕阅读器列表**（`sr-only`）列出画出的每个圈（§4.5 `visible-circle`），供无障碍与 e2e 断言。 |
| **小地图** | 只为 `relations.circles`（我是成员的圈）画标记：圆心位置一个 8×8 的方块，颜色按阶段（同上，Proposed 用描边无填充）。**不**画 `nearby` 中我不是成员的圈（README §11.1 的视野规则）。 |
| **邀请提示**（扩展 027 的 `InvitationPrompts`） | `relations.incoming` 中未过期的 `ToCircle` 也显示：「某某 邀请你加入圈「<圈名>」」+ 倒计时 + 接受 / 拒绝 → `POST circle/respond`。圈名取自 `nearby` 中同 id 的圈；取不到时显示"一个圈"。与 027 的搭话 / 升级邀请共用"最多 3 张"的上限与排序（按到期升序）。 |
| **右栏 `ChannelColumn`** | 「● 临时（圈）」段列出 `relations.circles`（按创建顺序，即服务器顺序）。每行：圈名、阶段标签（"待接受 Ns" / "凝固中 Ns" / "黄圈·开放" / "黄圈·不开放"，N 为剩余秒数、每秒刷新、到 0 显示"处理中…"）、未读角标（`✉N`，来自 `inbox` 同会话）、人数（`members.length`）。点行 → 打开该圈会话。行尾 `⋯` 菜单：「离开圈」（二次确认）；创建者另有「改名」（行内输入框，同名称规则）与「设为开放 / 设为不开放」（仅 Settled）。「● 永久（群）」段保持 027 的空状态。 |
| **圈横幅 `CircleBanner`** | 画布顶部偏下居中、邀请提示下方。当我**站在某个圈内**（`nearby` 中距离 ≤ 4）时显示一条：我是成员 → "你在圈「名」内 · <阶段标签>"；我不是成员且该圈 `Settled(Open)` → "圈「名」开放加入" + 「加入」按钮（`POST circle/join`）；不是成员且其他阶段 → "圈「名」<阶段标签>"（无按钮）。同时在多个圈内时取距离最近的一个。 |
| **聊天窗**（扩展 027 的 `ChatDock`） | 会话列表同时列出 `Direct` 与 `InCircle`：圈会话显示"◯ <圈名>"（圈名取自 `relations.circles`，取不到——即已消散或已离开——显示"已消散的圈"）。输入区的可写性与提示由 §4.4 `chatWritability` 决定：`outOfCircle` → "回到圈内才能发言"；`dissolved` → "圈已消散，只能查看记录"；`notMember` → "你已不在这个圈"；`expiredFriend` → 027 原文案。服务器返回 `OutOfRange` / `Conflict("circleDissolved")` 时同样显示对应文案。 |
| **HUD MP** | `PlayerCardHud` 的 MP 改为显示 `useMpEstimate` 的估算值（§2.5），每 250 ms 刷新一次显示。 |

### 2.2 命令与幂等

- 画圈的幂等键见 §2.1；其余圈命令（respond / join / leave / rename / openness）无幂等键，按钮在 `submitting` 期间禁用。
- 所有命令成功后立即触发一次 relations / inbox 同步与一次 nearby 轮询；`Unauthenticated` → `setSession({ kind: "anonymous" })`。
- 027 的 `AcquaintPicker` 搭话成功、`useConversation` 发送成功、本工单画圈成功后，调用 `recordSpend(cost)`（§2.5）；任一命令返回 `NotEnoughMp(required, current)` 时调用 `resetMp(current)`。

### 2.3 名称与显示

- 圈名是他人输入的内容：只作文本节点渲染；画布上**不**绘制圈名（避免在画布中排版不可信文本）。
- 成员显示名沿用 027 的 `cardStore` / `usePlayerNames`。

### 2.4 轮询

| 数据 | 条件 | 间隔 |
|---|---|---|
| `GET social/circle/nearby` | 已登录、连接为 `live`、页面可见 | 3 000 ms，失败退避与 027 `pollDelayMs` 相同；`Conflict("notInWorld")` 视为空列表、按成功间隔继续 |
| `relations` + `inbox` | 沿用 027 | 5 000 ms |

- 复用 027 的 `useVisiblePoll`（隐藏时停止、恢复可见立即一次、同类请求不并发）。
- 圈命令成功后调用两类轮询返回的 `refresh` 各一次。

### 2.5 MP 显示（推送到来之前的估算）

服务器只在进入世界与每次成功移动时推 `Status`（含 `mp`）；HTTP 扣费（画圈、搭话、发消息）不会推 `Status`（026b 才做）。为让 HUD 不显示过时的 MP，本工单在前端**估算**：

- `mpStore` 记 `{ base: number; baseAt: number (Date.now()); spent: number }`。
- `useMpEstimate(rules)`：`liveWorldStore.self` 的**对象引用**变化（新的 `Status`）时把 `base = self.mp`、`baseAt = now`、`spent = 0`；`recordSpend(cost)` 让 `spent += cost`；`resetMp(current)` 把 `base = current`、`baseAt = now`、`spent = 0`。
- 显示值 `estimateMp(base, baseAt, spent, now, rules) = clamp(0, mpMax, base + mpRegenPerSec · (now − baseAt)/1000 − spent)`；向下取整显示。
- 这只是显示：是否足额一律以服务器为准，前端不因估算值禁用任何按钮。026b 推送后本节取消（只需替换 `useMpEstimate` 内部）。

## 3. 允许修改的文件（白名单）

- `frontend/src/infrastructure/contract.ts`（只追加 §4.1）
- `frontend/src/infrastructure/socialClient.ts`（只追加 §4.2 的七个方法）
- `frontend/src/infrastructure/pixi/WorldRenderer.ts`（只追加 `setCircles` 与圈图层；现有方法行为不变）
- `frontend/src/shared/stores/circleStore.ts`、`mpStore.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/circles.ts`、`circles.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/social.ts`（只在 `socialErrorText` 中追加 `NotEnoughMp` 与 §4.4 列出的新 `Conflict` / `Forbidden` / `OutOfRange` 文案；`pendingPrompts` 不改）、`social.test.ts`（只追加用例）
- `frontend/src/pages/world/WorldPage/hooks/useNearbyCircles.ts`、`useMpEstimate.ts`（新建）；`useConversation.ts`（只改发送前的可写判断为 `chatWritability`，并在成功后 `recordSpend`、`NotEnoughMp` 时 `resetMp`）
- `frontend/src/pages/world/WorldPage/components/CircleDrawDialog.tsx`、`CircleBanner.tsx`（新建）；`ActionBar.tsx`（「画圈」）、`SideColumns.tsx`（只改 `ChannelColumn`，`FriendColumn` 不变）、`InvitationPrompts.tsx`（加 `ToCircle`）、`AcquaintPicker.tsx`（只加 `recordSpend` / `resetMp` 调用）、`ChatDock.tsx`（会话列表与可写判断）、`MinimapCorner.tsx`（圈标记）、`WorldViewport.tsx`（`setCircles` 与 `visible-circles` 列表）、`PlayerCardHud.tsx`（只改 MP 显示来源）
- `frontend/src/pages/world/WorldPage/index.tsx`（装配）
- `frontend/e2e/m3-circles.spec.ts`（新建）
- `collab/reports/028_rK.md`、`collab/reports/attachments/028/**`

不得修改：`src/generated/**`、`package*.json`、`playwright.config.ts`、其他 e2e 文件、`liveWorldStore.ts`、`liveReducer.ts`、`sessionStore.ts`、`socialStore.ts`、`chatStore.ts`、`cardStore.ts`、`theme.ts`、`useSocialSync.ts`、`httpClient.ts`、任何后端与契约文件。现有 `data-testid` 全部保持原义（027 的全部、`channel-column`、`mp-value`、`minimap`、`minimap-you`、`world-canvas` 等）。

## 4. 冻结的类型与签名

### 4.1 `contract.ts` 追加

```ts
export type {
  Circle, CirclePhase, Openness,
  CircleCreateRequest, CircleRespondRequest, CircleRequest, CircleRenameRequest, CircleOpennessRequest,
} from "../generated/models";
export {
  postApiV1SocialCircleCreate200Response as CircleSchema,
  getApiV1SocialCircleNearby200Response as NearbyCirclesSchema,
  postApiV1SocialCircleCreateBody as CircleCreateRequestSchema,
  postApiV1SocialCircleRenameBody as CircleRenameRequestSchema,
} from "../generated/validators";
```

（若生成名不同，按实际名称再导出为左侧名字，并在回执中列出。）

### 4.2 `socialClient` 追加

```ts
createCircle(name: string, key: string): Promise<Outcome<Circle>>;          // 先用 CircleCreateRequestSchema 校验
respondCircle(circle: string, accept: boolean): Promise<Outcome<Circle>>;
joinCircle(circle: string): Promise<Outcome<Circle>>;
leaveCircle(circle: string): Promise<Outcome<null>>;                       // 204，用 sendJsonNoContent
renameCircle(circle: string, name: string): Promise<Outcome<Circle>>;
setOpenness(circle: string, openness: Openness): Promise<Outcome<Circle>>;
nearbyCircles(): Promise<Outcome<Circle[]>>;
```

### 4.3 渲染器与 store

```ts
// infrastructure/pixi/WorldRenderer.ts 追加
export type CircleShape = { id: string; cx: number; cy: number; radius: number; style: CircleStyle };
setCircles(circles: ReadonlyArray<CircleShape>): void;   // cx/cy 为格坐标（圆心格中心），radius 为格数

// shared/stores/circleStore.ts（私有 store，只导出 use / get / set）
export type CircleState = { nearby: readonly Circle[]; syncedAt: number | null };
export const useCircles / getCirclesSnap / setCircles;   // setCircles(null) = 重置；卸载世界页或登出时重置

// shared/stores/mpStore.ts
export type MpLedger = { base: number; baseAt: number; spent: number } | null;
export const useMpLedger / getMpLedgerSnap;
export function recordSpend(cost: number): void;
export function resetMp(current: number, nowMs?: number): void;
export function rebaseMp(mp: number, nowMs?: number): void; // 新 Status 到达时调用
```

### 4.4 纯函数（`pages/world/WorldPage/functions/circles.ts`）

```ts
export type CircleStyle = { color: string; dashed: boolean; fillAlpha: number };
/** Proposed → circleProposed 虚线、0；Forming → circleForming 实线、0；Settled(Open) → circleSettled、0.18；Settled(Closed) → 0.08；Dissolved → null（不画）。 */
export function circleStyle(phase: CirclePhase): CircleStyle | null;
/** 圆心格中心。 */
export function circleCenter(circle: Circle): Pos;
/** 位置到圆心格中心的距离 ≤ radius（含边界）。 */
export function insideCircle(pos: Pos, circle: Circle, radius: number): boolean;
/** "待接受 Ns" / "凝固中 Ns" / "黄圈·开放" / "黄圈·不开放" / "已消散"；剩余 ≤ 0 → "处理中…"；N 向上取整。 */
export function phaseLabel(phase: CirclePhase, nowMs: number): string;
export type CircleRow = { circle: Circle; unread: number; isCreator: boolean };
export function circleRows(relations: Relations, inbox: readonly InboxEntry[], me: string): CircleRow[];
/** 未过期的 ToCircle，按 expiresAt 升序。 */
export function circlePrompts(relations: Relations, nowMs: number): Invitation[];
export type BannerState =
  | { kind: "none" }
  | { kind: "member"; circle: Circle }
  | { kind: "joinable"; circle: Circle }
  | { kind: "visitor"; circle: Circle };
/** 我所在的、距离最近的圈（nearby 中，不含 Dissolved）；同距离按 id。 */
export function bannerState(pos: Pos | null, nearby: readonly Circle[], me: string, radius: number): BannerState;
export type Writability =
  | { writable: true }
  | { writable: false; reason: "expiredFriend" | "outOfCircle" | "dissolved" | "notMember" | "unknown" };
/** Direct：沿用 027 的规则；InCircle：relations.circles 中有该圈 → 未消散且 insideCircle(localPos) 才可写，否则 outOfCircle；不在 relations.circles 中 → inbox 中仍有该会话则 dissolved，否则 notMember。localPos 为 null → outOfCircle。 */
export function chatWritability(conversation: string, inbox: readonly InboxEntry[], relations: Relations | null,
  localPos: Pos | null, radius: number, nowMs: number): Writability;
export function estimateMp(ledger: { base: number; baseAt: number; spent: number }, nowMs: number,
  rules: Pick<GameRules, "mpMax" | "mpRegenPerSec">): number;
export function circleNameError(name: string): string | null;  // 去首尾空白后 1–24 码点，否则 "名称须为 1–24 字"
```

`socialErrorText` 追加的映射：

| 失败 | 文案 |
|---|---|
| `NotEnoughMp(required, current)` | MP 不足（需要 {required}，当前 {floor(current)}） |
| `OutOfRange` | 沿用 027："距离太远（需在 {maxDistance} 格内）" |
| `Conflict("circleDissolved")` | 圈已消散 |
| `Conflict("alreadyMember")` | 你已在这个圈里 |
| `Conflict("notMember")` | 你不在这个圈里 |
| `Conflict("notSettled")` | 只有黄圈可以设置开放 |
| `Forbidden("circleClosed")` | 这个圈不开放加入 |
| `Forbidden("notCreator")` | 只有画圈的人可以这样做 |
| `NotFound("circle")` | 圈不存在 |

### 4.5 新增 `data-testid`

| testid | 位置 / 含义 |
|---|---|
| `circle-draw`（动作栏按钮）、`circle-draw-dialog`、`circle-name-input`、`circle-draw-confirm`、`circle-draw-cancel`、`circle-draw-error` | 画圈 |
| `visible-circles`（`sr-only` 列表）、`visible-circle`（`data-circle`、`data-phase` ∈ Proposed/Forming/Settled、`data-openness`） | 画布上画出的圈 |
| `minimap-circle`（`data-circle`、`data-phase`） | 小地图标记 |
| `circle-row`（`data-circle`、`data-phase`）、`circle-phase`、`circle-unread`、`circle-members`、`circle-menu`、`circle-leave`、`circle-rename`、`circle-rename-input`、`circle-rename-confirm`、`circle-openness` | 右栏 |
| `invitation-prompt`（沿用；`data-subject="ToCircle"`、另加 `data-circle`） | 圈邀请 |
| `circle-banner`（`data-kind`、`data-circle`）、`circle-join` | 圈横幅 |
| `conversation-item` 沿用；圈会话另有 `data-channel="InCircle"`（私聊为 `Direct`） | 聊天窗 |

## 5. 行为规格（单元测试，vitest）

| # | 函数 | 期望 |
|---|---|---|
| U11 | `circleStyle` | 四个阶段的颜色、虚线、填充透明度按 §4.4；Dissolved → null |
| U12 | `insideCircle`、`circleCenter` | 圆心格 (10,10)：位置 (14.5,10.5) 距离 4.0 在内、(14.6,10.5) 不在；圆心为 (10.5,10.5) |
| U13 | `phaseLabel` | Proposed 剩 59.2 s → "待接受 60s"；Forming 剩 0.4 s → "凝固中 1s"；剩 0 / 负 → "处理中…"；Settled Open / Closed；Dissolved |
| U14 | `circleRows`、`circlePrompts` | 未读取同会话值、缺省 0；`isCreator`；`circlePrompts` 只取未过期 `ToCircle`、按到期升序，不含搭话 / 升级 |
| U15 | `bannerState` | 不在任何圈 → none；在成员圈 → member；在非成员 Settled(Open) → joinable；在非成员 Forming → visitor；两圈重叠取近者；Dissolved 忽略 |
| U16 | `chatWritability` | Direct 有效好友 → 可写、过期 → expiredFriend；InCircle 圈内 → 可写；圈外 / localPos null → outOfCircle；不在 relations 但在 inbox → dissolved；都不在 → notMember |
| U17 | `estimateMp` | base 50、2.5 s 后、spent 15、regen 4/s → 45；上限 100、下限 0 |
| U18 | `circleNameError`、`socialErrorText`（追加） | "  圈  " 合法；"" 与 25 个汉字不合法；`NotEnoughMp(15, 7.9)` → "MP 不足（需要 15，当前 7）"；§4.4 表格逐行 |

## 6. 禁止事项

- 不新增依赖；不手改生成物；不在 `localStorage` / `sessionStorage` 存任何东西。
- 圈名、消息正文只作文本节点渲染；画布不绘制文本。
- 不新增或改动后端端点；不在 WebSocket 上发送新帧；**不得**用零距离 `Step` 或任何移动帧来刷新 MP。
- 小地图不得显示我不是成员的圈或其他玩家。
- 不实现群、驱赶、托管、实时推送。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。浏览器一律用**无头完整 Chromium**（与 027 相同的入口与参数）。`verify.ps1` 中 `sbt loadTest` 一步只因负载用例超时失败时，按 030 评审 §3 允许原样复跑一次；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 027 的全部单元用例与本工单 U11–U18） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端与 `npm run dev`，`npx playwright test e2e/m3-circles.spec.ts`（四个独立上下文 A、B、C、D，随机新账号，1440×900，测试超时 6 分钟）：<br>① 四人进入世界；D 按住 D 键 2.5 秒离开出生点（与 A 距离 > 4）。<br>② A 点「画圈」，输入名称"测试圈"，确认：5 秒内 A 的 `mp-value` ≤ 86；A 的 `visible-circle` 出现 `data-phase=Proposed`；A 的 `circle-row` 出现。B、C 在 7 秒内出现 `invitation-prompt[data-subject=ToCircle]`，D 没有。<br>③ B 接受：7 秒内 A 的 `circle-row` 的 `data-phase=Forming`，`circle-phase` 显示"凝固中 Ns"（N ≤ 120）。C 接受：`circle-members` 为 3。<br>④ 三人不动，等待直到 A 的 `circle-row` `data-phase=Settled`（上限 140 秒）；`circle-phase` 为"黄圈·不开放"；A、B、C 的 `visible-circle` 都为 `Settled`；`minimap-circle` 出现在 A 的小地图。<br>⑤ A 菜单「设为开放」：`circle-phase` 7 秒内为"黄圈·开放"。<br>⑥ D 按住 A 键 2.5 秒走回圈内：D 的 `circle-banner[data-kind=joinable]` 在 4 秒内出现；点 `circle-join`：D 的 `circle-row` 出现，横幅变为 `member`。D 的小地图有 `minimap-circle`，且 D 在第 ① 步离开期间小地图**没有**该标记。<br>⑦ B 打开圈会话（`conversation-item[data-channel=InCircle]`），发送"大家好"：其余三人 5 秒内看到该消息，标签为"人类"；第 1 条为系统消息"… 画了一个圈「测试圈」"。<br>⑧ C 按住 D 键 2.5 秒走出圈：C 的输入框禁用，`chat-readonly` 显示"回到圈内才能发言"；C 仍能看到 ⑨ 中 D 发的新消息。<br>⑨ D 在圈内发一条消息，然后「离开圈」并确认：D 的 `circle-row` 消失，D 的会话列表中不再有该圈；A 的 `circle-members` 为 3。 | 全部通过 | 测试输出；`rK-draw.png`（A，Proposed 虚线）、`rK-forming.png`（A，Forming 与倒计时）、`rK-settled.png`（A，黄圈与右栏）、`rK-join.png`（D，横幅）、`rK-circle-chat.png`（B，圈聊）、`rK-out-of-circle.png`（C，只读提示）；每步的 A MP 读数表 |
| A5 | 同一环境运行 027 的 `e2e/m3-friends.spec.ts` 与 `e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts` | 全部通过 | 测试输出 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件；`git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- A4 每一步的实际耗时（尤其 ④ 从 C 接受到读到 Settled 的秒数）与 A 的 MP 读数表（估算值与下一次 `Status` 的实际值对照）。
- `setCircles` 的虚线实现方式与图层顺序；`contract.ts` 的实际生成名（若与 §4.1 不同）。
- `m1-presence`（有头）不在本工单运行；029 的 M3 验收会在独立桌面上回归。

## 9. 已裁定事项（起草时的开放问题）

1. **MP 新鲜度**：采用 §2.5 的前端估算；`NotEnoughMp(required, current)` 返回时用 `current` 重置估算。不加 `GET world/self`；026b 的 `Status` 推送到来后只替换 `useMpEstimate` 内部。估算只用于显示，不禁用任何按钮。
2. **圈邀请 60 秒过期**：按 026 的语义如实显示，不补发；Forming 阶段的后来者等 `Settled(Open)` 后走进圈内加入。
3. **画布不画圈名**：同意；名称标签留到 M6 的视觉打磨。
4. **E2E 时长**：真实等待 `formingSec`（约 3–4 分钟）可以接受；测试超时 6 分钟。
5. **`nearby` 每 3 秒轮询**：可以接受，026b 后取消。
6. **小地图只显示我是成员的圈**：同意，与 README §11.1"小地图不显示视野外信息"的口径一致；画布显示视野内全部圈。