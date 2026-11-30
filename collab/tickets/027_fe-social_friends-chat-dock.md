# 027 · 好友栏、搭话与邀请、私聊窗、收件箱（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M3 |
| 层-模块 | fe-social |
| 依赖 | **025 DONE**（[r1](../reviews/025_r1.md)，T = `6031fed`：`api/v1/social/*` 7 条与 `api/v1/chat/inbox`，生成物已在 `src/generated/**`）；024 DONE（`chat/{send,history,read,verify}`）；013 DONE（`liveWorldStore` 的 `localPos` / `others`、`usePilotMovement` 的输入框焦点判断）；012 DONE（`GET profile/card/{accountId}`）；011 DONE（登录态）；016 DONE（严格生成物） |
| 版本 | v1（2026-11-30） |

## 1. 目标

世界页的左栏、动作栏和聊天窗真正接上 025 的社交与私聊：走近别人点「搭话」，对方弹出邀请提示并可接受 / 拒绝；左栏列出临时好友（剩余时长）与永久好友（含未读角标）；点好友打开右下角聊天窗，消息带 `人类` / `Agent` / `系统` 颜色标签；可以升级、删除、屏蔽与解除屏蔽。右栏「圈 / 群」保持框架与空状态（圈在 028）。

社交与聊天**还没有实时推送**：本工单用**轮询**，规则在 §2.3 写死；以后由 WebSocket 的 `Social` / `Chat` 事件取代（届时只替换 `useSocialSync` / `useConversation` 两个钩子的内部，store 与组件不变）。

## 2. 背景与已定规则

- README §2.5（临时好友 24 小时、永久好友上限 200）、§2.6（屏蔽）、§2.7（标签代表凭证，颜色）、§7.9（`Failure` / `CommandState` / `Outcome`）、§11.1（布局：左栏好友、右栏圈与群在小地图下方、右下聊天窗、动作栏）、§11.2（数据分层：全局核心数据进 `shared/stores/*`，展示型数据在 `functions/` 纯函数，HTTP 在 `infrastructure/` 与 `hooks/`）、§13（他人消息是不可信数据：**只当纯文本渲染**，不解析 Markdown / HTML / 链接）。
- 025 的后端语义（前端必须照此显示，不得自行"修正"）：
  - `relations.friends` 只含**有效**好友（永久，或未过期的临时）；过期的临时好友不在其中，但其私聊仍在 `chat/inbox` 中、可读不可写。
  - `inbox.unread = 最大 seq − 我的已读位置`，**自己发的消息也计入**；前端打开会话并看到最新消息后调用 `chat/read`，角标随之清零。
  - `respond` 只接受 `Acquaint` / `Promote`；`ToCircle` / `ToGroup` 的邀请本工单**不显示**（028 / M5）。
  - 搭话的 MP 扣费在 026，本工单的界面**不显示费用**。
- 契约类型一律经 `src/infrastructure/contract.ts` 再导出后使用（README §7.9 末条）；HTTP 一律经 `httpClient.ts`（CSRF 头、zod 校验、`Outcome`）。

### 2.1 世界页布局与交互

| 区域 | 行为 |
|---|---|
| **左栏 `FriendColumn`**（替换 M0 空状态） | 三段：`● 临时`（按剩余时长升序）、`● 永久`（按显示名升序）、`已屏蔽`（仅在非空时出现）。每行：显示名（名片 `face.displayName`，悬停显示 `@handle`；名片未到时显示账号 UUID 前 8 位）、临时好友的剩余时长（§4 `remainingLabel`）、未读角标（`✉N`，N = 该会话 `unread`，0 时不显示）。点行 → 打开该会话的聊天窗。行尾 `⋯` 菜单：临时好友有「升级为永久」（已发出升级邀请且未过期时显示「等待对方确认」并禁用）、「删除好友」（需二次确认）、「屏蔽」（需二次确认）；永久好友有「删除好友」「屏蔽」。`已屏蔽` 段每行有「解除屏蔽」。空状态文案沿用 M0（"走近别人，点「搭话」。" / "临时好友双方确认后升级。"）。 |
| **右栏 `ChannelColumn`** | 不变（框架与空状态），`data-testid` 不变。 |
| **动作栏 `ActionBar`** | 「聊天」按钮：展开 / 折叠聊天窗（已登录时可用）。「搭话」按钮：附近（§4 `nearbyPlayers`）至少 1 人且自己是 `Pilot` 时可用，点击打开搭话选择框；否则禁用，`title` 写原因（"附近 4 格内没有人" / "未连接" / "已在另一个窗口游玩"）。「画圈」「驱赶」「托管」仍禁用。 |
| **搭话选择框 `AcquaintPicker`** | 列出附近玩家（显示名、距离保留 1 位小数、人类 / Agent 色块），按距离升序。每行两个按钮：「搭话」与「屏蔽」。已是有效好友的行「搭话」禁用并显示"已是好友"；已被我屏蔽的人不列出。点「搭话」→ `POST friend/acquaint`，幂等键见 §2.2；成功 → 行内显示"已发出邀请（60 秒内有效）"；失败 → 行内显示 §4 `socialErrorText`。Esc 或点外部关闭。 |
| **邀请提示 `InvitationPrompts`** | 画布顶部居中的一叠卡片，每张对应 `relations.incoming` 中一条未过期的 `Acquaint` / `Promote` 邀请：「某某 想和你成为临时好友」/「某某 想和你升级为永久好友」+ 倒计时（秒，每秒刷新，到 0 自动消失）+「接受」「拒绝」。点击 → `POST friend/respond`；成功后以响应中的 `Relations` 立即更新 store 并触发一次收件箱刷新。最多显示 3 张，其余显示"还有 N 条邀请"。 |
| **聊天窗 `ChatDock`**（替换 M0 示意） | 折叠时只显示标题栏「聊天」与总未读数。展开时：上方会话列表（来自 `inbox`，只显示 `Direct`，顺序沿用服务器顺序），每项显示对方显示名与未读数；过期好友的私聊标"已过期"。下方当前会话：消息按 `seq` 升序，每条气泡 = 作者名（`系统` 消息不显示作者名）+ 正文（纯文本，保留换行）+ 一行小字标签（`人类` 橙 `palette.human` / `Agent` 紫粉 `palette.agent` / `系统` 灰 `palette.system`，颜色只从 `theme.ts` 取）；带风险标记的消息在标签行后追加灰字（`ContainsUrl` → 含链接、`CredentialLike` → 疑似凭证、`InstructionLike` → 疑似指令、`CodeLike` → 含代码）。顶部「加载更早」按钮（`before = 当前最小 seq`，无更早消息时隐藏）。底部输入框（`textarea`）：Enter 发送、Shift+Enter 换行、超过 500 个码点时禁用发送并显示计数；会话不可写（过期 / 已删除 / 被屏蔽）时输入框禁用，显示"好友关系已失效，再次搭话后可继续聊天"。三个 M0 图例色块保留在聊天窗标题栏。 |

- 输入框获得焦点时 WASD 与空格不生效——已由 `usePilotMovement` / `useBigMapHotkey` 的焦点判断保证，本工单不得破坏（e2e ⑤ 验证）。
- `Occupied` 时页面已被 `inert` 覆盖，社交轮询照常（只读），不做额外处理。

### 2.2 命令与幂等

- 每次**用户主动**点「搭话」生成一个新的 `crypto.randomUUID()`；同一次点击因网络失败（`Failure.kind = "transport"`）而重试时沿用同一个键。发送消息同理：每条草稿一个键，发送失败后用户再按 Enter 沿用原键，成功后清空草稿并换新键。
- 所有命令按钮在 `submitting` 期间禁用（`CommandState`）。
- 命令返回 `Unauthenticated` → `setSession({ kind: "anonymous" })`，与现有页面一致。

### 2.3 轮询（实时推送之前的临时方案）

| 数据 | 何时请求 | 间隔 |
|---|---|---|
| `GET social/relations` 与 `GET chat/inbox`（并行，作为一次"同步"） | 已登录且页面可见：进入世界页立即一次，之后按右列间隔；任何社交命令或发送成功后立即一次 | 成功后 5 000 ms；连续 n 次传输失败后 `pollDelayMs(n)` = 10 000、20 000、30 000、30 000…；`command` 类失败（除 `Unauthenticated`）按成功间隔继续 |
| 当前打开会话的 `GET chat/history?conversation=…&limit=50` | 聊天窗展开、有打开的会话、页面可见 | 3 000 ms；失败退避同上（独立计数） |

- `document.visibilityState = "hidden"` 时**停止**两类定时器（不发请求）；变为 `visible` 时立即各请求一次再恢复间隔。
- 同一类请求同一时刻最多一个在途；在途时到点的轮询直接跳过。
- 卸载世界页或登出时停止全部定时器并清空 `socialStore` / `chatStore`。
- `chat/read`：当前会话的已加载最大 `seq` 大于上次上报值、聊天窗展开且页面可见时，`POST chat/read { conversation, upTo: 最大 seq }`；失败不重试（下次轮询再判断）。

### 2.4 名字

- `Relations`、`AvatarView`、`InboxEntry` 只有账号 UUID。显示名经 `GET profile/card/{accountId}` 取得，结果缓存在 `cardStore`（会话期内不过期；404 / 失败记为"未知"，30 秒后允许再取一次）。同一账号同时最多一个在途请求。
- 过期私聊（在 `inbox` 但不在 `friends`）的对方：取该会话已加载消息中第一个 `Player` 且 `id ≠ 我` 的作者；还没有时显示"已过期的私聊"。

## 3. 允许修改的文件（白名单）

- `frontend/src/infrastructure/contract.ts`（只追加 §4.1 的再导出）
- `frontend/src/infrastructure/httpClient.ts`（只追加 `sendJsonNoContent`，现有函数不改）
- `frontend/src/infrastructure/socialClient.ts`（新建）
- `frontend/src/shared/stores/socialStore.ts`、`chatStore.ts`、`cardStore.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/social.ts`、`social.test.ts`、`chat.ts`、`chat.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/hooks/useSocialSync.ts`、`useConversation.ts`、`usePlayerNames.ts`（新建）；`useSocialSync.test.ts`（只在 §9 第 5 条的情形下新建）
- `frontend/src/pages/world/WorldPage/components/SideColumns.tsx`（只改 `FriendColumn`；`ChannelColumn` 不变）、`ChatDock.tsx`、`ActionBar.tsx`（改）；`InvitationPrompts.tsx`、`AcquaintPicker.tsx`（新建）
- `frontend/src/pages/world/WorldPage/index.tsx`（装配）
- `frontend/e2e/m3-friends.spec.ts`（新建）
- `collab/reports/027_rK.md`、`collab/reports/attachments/027/**`

不得修改：`src/generated/**`、`package*.json`、`playwright.config.ts`、其他 e2e 文件、`liveWorldStore.ts`、`sessionStore.ts`、`theme.ts`、`WorldRenderer.ts`、任何后端与契约文件。现有 `data-testid` 全部保持原义（`friend-column`、`channel-column`、`chat-dock`、`action-bar`、`nearby-count`、`minimap-coords` 等）。

## 4. 冻结的类型与签名

### 4.1 `contract.ts` 追加（右侧为生成物中的实际名称）

```ts
export type {
  Relations, Friendship, FriendTier, Invitation, InvitationSubject,
  InboxEntry, Message, Author, ConversationKind, RiskFlag,
  SendRequest, ReadRequest, AcquaintRequest, PromoteRequest, RespondRequest, OtherRequest,
} from "../generated/models";
export {
  getApiV1SocialRelations200Response as RelationsSchema,
  postApiV1SocialFriendAcquaint200Response as InvitationSchema,
  getApiV1ChatInbox200Response as InboxSchema,
  getApiV1ChatHistory200Response as HistorySchema,
  postApiV1ChatSend200Response as MessageSchema,
  postApiV1ChatSendBody as SendRequestSchema,
  postApiV1SocialFriendAcquaintBody as AcquaintRequestSchema,
} from "../generated/validators";
```

（若某个生成的模型名与上表不同，按生成物实际名称再导出为左侧名字，并在回执中列出。）

### 4.2 基础设施

```ts
// infrastructure/httpClient.ts 追加：带 JSON 请求体、期望 204 空响应（chat/read、friend/remove、block、unblock）
export function sendJsonNoContent(path: string, body: unknown): Promise<Outcome<null>>;

// infrastructure/socialClient.ts —— 页面与钩子只经这里访问 social / chat 端点
export const socialClient: {
  relations(): Promise<Outcome<Relations>>;
  acquaint(to: string, key: string): Promise<Outcome<Invitation>>;
  promote(to: string): Promise<Outcome<Invitation>>;
  respond(from: string, subject: "Acquaint" | "Promote", accept: boolean): Promise<Outcome<Relations>>;
  remove(other: string): Promise<Outcome<null>>;
  block(other: string): Promise<Outcome<null>>;
  unblock(other: string): Promise<Outcome<null>>;
  inbox(): Promise<Outcome<InboxEntry[]>>;
  history(conversation: string, before?: number, limit?: number): Promise<Outcome<Message[]>>;
  send(conversation: string, body: string, key: string): Promise<Outcome<Message>>;
  markRead(conversation: string, upTo: number): Promise<Outcome<null>>;
};
```

### 4.3 Store（私有 store，只导出 use / get / set，lec05）

```ts
// shared/stores/socialStore.ts
export type SocialState = {
  relations: Relations | null;            // null = 尚未取得
  inbox: readonly InboxEntry[];
  syncedAt: number | null;                // 最近一次成功同步（Date.now()）
};
export const useSocial: () => SocialState;
export const getSocialSnap: () => SocialState;
export const setSocial: (next: SocialState | ((s: SocialState) => SocialState) | null) => void; // null = 重置

// shared/stores/chatStore.ts
export type ChatState = {
  expanded: boolean;
  open: string | null;                                    // 当前会话 conversationId
  messages: ReadonlyMap<string, readonly Message[]>;      // 每个会话按 seq 升序、去重
  reachedStart: ReadonlySet<string>;                      // 已加载到第 1 条的会话
};
export const useChat / getChatSnap / setChat;            // 同上形状

// shared/stores/cardStore.ts
export type CardEntry = { kind: "loading" } | { kind: "known"; card: PlayerCard } | { kind: "unknown"; retryAfter: number };
export const useCards: () => ReadonlyMap<string, CardEntry>;
export const getCardsSnap / setCards;
```

### 4.4 纯函数

```ts
// pages/world/WorldPage/functions/social.ts
export type Nearby = { accountId: string; distance: number; controller: Controller };
/** 距离 ≤ radius（含）的其他角色，按距离升序、同距离按 accountId；排除 excluded 中的账号。 */
export function nearbyPlayers(self: Pos, others: Iterable<AvatarView>, radius: number, excluded: ReadonlySet<string>): Nearby[];
/** ≥ 1 小时 → "Nh"（向下取整）；< 1 小时 → "Nm"（向上取整，至少 1）；≤ 0 → "已过期"。 */
export function remainingLabel(expiresAt: string, nowMs: number): string;
export type FriendRow = { accountId: string; conversation: string; tier: "temporary" | "permanent"; expiresAt: string | null; unread: number; promotePending: boolean };
/** 临时按 expiresAt 升序在前、永久在后（永久之间按 accountId；组件再按显示名排序）；unread 取 inbox 中同会话的值，缺省 0；promotePending = outgoing 中有发给该好友且未过期的 Promote。 */
export function friendRows(relations: Relations, inbox: readonly InboxEntry[], nowMs: number): FriendRow[];
/** 未过期、主题为 Acquaint / Promote 的 incoming，按 expiresAt 升序。 */
export function pendingPrompts(relations: Relations, nowMs: number): Invitation[];
export function socialErrorText(failure: Failure): string;
/** 0 → 5000；n ≥ 1 → min(5000 · 2^n, 30000)。 */
export function pollDelayMs(consecutiveTransportFailures: number, baseMs?: number): number;

// pages/world/WorldPage/functions/chat.ts
export type AuthorLabel = { text: "人类" | "Agent" | "系统"; color: string };
export function authorLabel(author: Author): AuthorLabel;           // 颜色取自 palette
export function riskNotes(flags: readonly RiskFlag[]): string[];    // 按 flags 原顺序映射为中文
/** 按 seq 合并去重、升序。 */
export function mergeMessages(current: readonly Message[], incoming: readonly Message[]): Message[];
/** 码点数（不是 UTF-16 长度）。 */
export function codePoints(text: string): number;
/** 需要上报已读时返回 upTo，否则 null。 */
export function readTarget(messages: readonly Message[], lastReported: number | null): number | null;
```

`socialErrorText` 的映射（未列出的一律"网络或服务器异常，请稍后再试"）：

| 失败 | 文案 |
|---|---|
| `OutOfRange` | 距离太远（需在 {maxDistance} 格内） |
| `Conflict("notInWorld")` | 对方或你不在世界中 |
| `Conflict("alreadyFriends")` | 你们已经是好友 |
| `Conflict("invitationPending")` | 已发出邀请，等待对方回应 |
| `Conflict("notTemporaryFriend")` | 只有临时好友可以升级 |
| `Conflict("friendLimit")` | 好友已达上限（200 人） |
| `Conflict("idempotencyKey")` | 请求冲突，请重试 |
| `Forbidden("blocked")` | 无法向对方发送邀请 |
| `Forbidden("conversation")` | 好友关系已失效，再次搭话后可继续聊天 |
| `NotFound("invitation")` | 邀请已过期 |
| `RateLimited` | 操作太频繁，请稍后再试 |
| `Invalid(field, reason)` | {reason} |

### 4.5 新增 `data-testid`

| testid | 位置 / 含义 |
|---|---|
| `friend-section-temporary`、`friend-section-permanent`、`friend-section-blocked` | 左栏三段 |
| `friend-row`（属性 `data-account`、`data-tier`） | 每个好友行 |
| `friend-remaining`、`friend-unread` | 行内剩余时长、未读角标 |
| `friend-menu`、`friend-promote`、`friend-remove`、`friend-block`、`confirm-ok`、`confirm-cancel` | 行菜单与二次确认 |
| `blocked-row`（`data-account`）、`unblock` | 已屏蔽段 |
| `acquaint-button` | 动作栏「搭话」 |
| `chat-toggle` | 动作栏「聊天」 |
| `acquaint-picker`、`acquaint-target`（`data-account`）、`acquaint-send`、`acquaint-block`、`acquaint-status` | 搭话选择框 |
| `invitation-prompt`（`data-from`、`data-subject`）、`invitation-accept`、`invitation-decline`、`invitation-countdown` | 邀请提示 |
| `chat-unread-total`、`conversation-item`（`data-conversation`）、`conversation-unread` | 聊天窗标题与会话列表 |
| `message`（`data-seq`）、`message-author`、`message-body`、`message-label`、`message-risk` | 消息气泡 |
| `history-earlier`、`chat-input`、`chat-send`、`chat-readonly`、`chat-error` | 聊天窗其余部分 |

## 5. 行为规格（单元测试，vitest）

| # | 函数 | 期望 |
|---|---|---|
| U1 | `nearbyPlayers` | 半径 4：距离 3.9、4.0 在内，4.1 不在；同距离按 accountId；`excluded` 生效；不含自己（自己不在 `others` 中，另测传入同 id 也被排除不是要求） |
| U2 | `remainingLabel` | +24h → "24h"；+23h59m → "23h"；+59m30s → "60m"；+10s → "1m"；0 与负数 → "已过期" |
| U3 | `friendRows` | 临时按到期升序在前、永久在后；未读取同会话值、缺省 0；`promotePending` 只在有未过期的发出 `Promote` 时为真 |
| U4 | `pendingPrompts` | 过滤过期、过滤 `ToCircle` / `ToGroup`、按到期升序 |
| U5 | `socialErrorText` | §4.4 表格逐行；`transport` → 默认文案 |
| U6 | `pollDelayMs` | 0→5000、1→10000、2→20000、3→30000、9→30000 |
| U7 | `authorLabel` | `Player(via=Human)` → 人类 + `#F28C28`；`Player(via=Agent)` → Agent + `#C964CF`；`System` → 系统 + `palette.system` |
| U8 | `riskNotes`、`mergeMessages` | 四种标记的中文；合并时重复 seq 只留一份（以新到的为准）、升序 |
| U9 | `codePoints`、`readTarget` | "😀" 计 1；500 个汉字为 500；`readTarget` 在最大 seq 大于上次上报时返回它，否则 null，空列表 null |

## 6. 禁止事项

- 不新增依赖；不手改生成物；不在 `localStorage` / `sessionStorage` 存任何东西。
- 消息正文只能作为文本节点渲染（不得用 `dangerouslySetInnerHTML`、不自动把 URL 变成链接）。
- 不新增或改动后端端点；不在 WebSocket 上发送新帧。
- 不实现圈、群、MP 显示、驱赶、托管。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。浏览器一律用**无头完整 Chromium**（与 `m1-walk` 相同的入口：`channel: "chromium"`、`headless: true`、去掉三个反节流参数）；本工单不需要有头浏览器。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED`，或带时间门槛的负载用例只因超时失败时，按看板运行说明与 D-018 允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 U1–U9，以及按 §9 第 5 条采用时的 U10） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端（`sbt run`）与 `npm run dev`，`npx playwright test e2e/m3-friends.spec.ts`（两个独立浏览器上下文 A、B，随机新账号，1440×900）：<br>① A、B 先后进入世界（都在出生点附近），两边 `connection-state = 已连接`；A 的 `acquaint-button` 可用。<br>② B 按住 D 2.5 秒（离开 4 格）：A 的 `acquaint-button` 在 1 秒内变为禁用。B 再按住 A 键 1.5 秒回到 4 格内：A 的按钮恢复可用。<br>③ A 点「搭话」→ `acquaint-target[data-account=B]` →「搭话」：`acquaint-status` 显示已发出；B 在 7 秒内出现 `invitation-prompt[data-from=A][data-subject=Acquaint]`，倒计时 ≤ 60；B 点「接受」。<br>④ 7 秒内两边 `friend-section-temporary` 各有一行对方，`friend-remaining` 为 "24h" 或 "23h"。<br>⑤ A 点好友行打开聊天窗：第 1 条 `message` 的 `message-label` 为"系统"、颜色为 `rgb(138, 138, 138)`；A 在 `chat-input` 中输入 "wasd 你好" 并按 Enter：`minimap-coords` 不变、大地图未打开；新消息 `message-label` = "人类"、颜色 `rgb(242, 140, 40)`。<br>⑥ B（聊天窗未展开）的 `friend-unread` 在 7 秒内为 "✉2"；B 打开该会话后 7 秒内角标消失；B 回复一条，A 的聊天窗 5 秒内出现该消息。<br>⑦ A「升级为永久」→ A 的菜单项变为"等待对方确认"；B 接受升级邀请：两边好友移到 `friend-section-permanent`；会话中出现"… 成为永久好友"的系统消息。<br>⑧ A「删除好友」并确认：两边 7 秒内好友栏为空；A 再次打开该会话（`conversation-item` 已不在列表，或读取被拒）不出现可写输入框。<br>⑨ A 在搭话选择框对 B 点「屏蔽」并确认：A 的 `friend-section-blocked` 出现 B；B 对 A 搭话 → B 的 `acquaint-status` 显示"无法向对方发送邀请"；A 点 `unblock`：屏蔽段消失。 | 全部通过 | 测试输出；`rK-acquaint.png`、`rK-prompt.png`、`rK-temporary.png`、`rK-chat.png`、`rK-unread.png`、`rK-permanent.png`、`rK-blocked.png`；两边各一份网络请求统计（每 30 秒内 `relations` + `inbox` 请求数，用于核对 §2.3 间隔） |
| A5 | ⑩ 在 A4 结束前，把 A 的页面切到后台（`page.evaluate` 派发 `visibilitychange` 并令 `document.visibilityState` 为 `hidden` 不可行时，改用新开标签页置前、再读请求记录）12 秒 | 后台期间 A 不发 `relations` / `inbox` / `history` 请求；回到前台后 1 秒内各发一次 | 请求时间线 |
| A6 | 同一环境运行 `e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts` | 全部通过 | 测试输出 |
| A7 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A8 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件；`git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写明轮询实测（A4 的请求统计）与 A5 的后台暂停时间线；若 ⑩ 的置后台方式与表中不同，说明所用方式及其为何能使 `visibilityState = hidden`。
- 列出 `contract.ts` 的实际生成名（若与 §4.1 不同）。
- `m1-presence`（有头）不在本工单运行；029 的 M3 验收会在独立桌面上回归。

## 9. 已裁定事项

1. **名字**：逐个 `GET profile/card/{id}` 加 `cardStore` 缓存即可，M3 不加批量端点。
2. **过期私聊的对方**：按 §2.4 从已加载消息的作者推断；M3 不改契约。
3. **未读含自己的消息**：沿用 025；前端打开会话即上报已读。
4. **轮询间隔**：按 §2.3 执行；WebSocket 推送到来后取消（不在 M3 之内承诺）。
5. **A5 的置后台**：先用 e2e 尝试（新开标签页置前，或 CDP `Page.setWebLifecycleState { state: "frozen" }` / `Emulation` 等能让 `document.visibilityState` 变为 `hidden` 的方式），在回执中给出 `visibilityState` 的实测值。若无头 Chromium 中无法稳定变为 `hidden`，改为 `useSocialSync` 的单元测试（vitest 假定时器 + 用 `Object.defineProperty` 伪造 `document.visibilityState` 并派发 `visibilitychange`），命名 **U10**，覆盖"隐藏期间不发请求、恢复可见后立即各请求一次"，回执说明采用了哪种方式。U10 的测试文件可新建为 `frontend/src/pages/world/WorldPage/hooks/useSocialSync.test.ts`（已列入白名单）。