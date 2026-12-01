# 041 · 用 `Relay` 推送取代社交与聊天的轮询（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4（可选，**不阻塞** 043；D-021） |
| 层-模块 | fe-realtime |
| 依赖 | **035 DONE**（[r1](../reviews/035_r1.md)：`ServerFrame.Relay(event)` 投递给受众账号的全部世界页，含 Monitor；社交扣费后推 `Status`）；**040 DONE**（共用 `WorldPage/index.tsx`；040 改 `liveReducer` 的 `Status` 分支）；027 ✔（`socialStore`、`chatStore`、`useVisiblePoll`、`useSocialSync`、`useConversation`）；028 ✔（`circleStore`、`useNearbyCircles`、`useMpEstimate`、`mpStore`） |
| 契约 | 不改（`Relay` 与全部事件类型已在 `ws-frames.schema.json`，生成物在 `src/generated/ws/**`） |
| 版本 | v1（2026-12-01）。**040 DONE 之前不得领取** |

## 1. 目标

035 之后，服务器已经在事务提交后把邀请、好友关系、圈变化与新消息以 `Relay` 推给受众的所有世界页，并在社交扣费后推 `Status`；但前端的 `liveReducer` 对 `Relay` 直接返回原状态，界面仍靠 027 / 028 的 3–5 秒轮询更新。本工单让前端**消费 `Relay`**：收到即更新 `socialStore` / `chatStore` / `circleStore`，把轮询降为 **30 秒兜底**；并保证漏掉推送（断线重连、页面在后台）时仍能自我纠正。

效果：另一个浏览器的消息、邀请与圈变化在 **1 秒内**出现（此前最多 5 秒）；安静时每个端点每 30 秒至多 2 次请求（此前关系与收件箱各 6 次、附近的圈 10 次、打开的会话 10 次）。

## 2. 背景与已定规则

- 035 的受众（[035 工单](../tickets/035_be-realtime_event-bus-relay.md) §2、[035_r1](../reviews/035_r1.md)）：`InvitationSent` / `InvitationClosed` → 发起者与接收者；`FriendshipChanged(a, b)` → a、b；`CircleChanged(circle)` → 提交后的成员 + 能看到圆心的在线账号 + 刚离开的成员；`Posted(message, audience)` → 会话的可读者（私聊双方 / 圈的当前成员）。发布总在事务提交之后；同一会话的消息按 seq 顺序投递。**投递不保证**：页面断线、Outbox 满、总线丢最旧都可能漏事件——所以前端必须把推送当作"加速"，正确性仍由轮询兜底与重连全量刷新保证。
- `World` 事件（`ControlChanged`、`GateChanged`、`Repelled`）不在本工单处理：`ControlChanged` 与闸门已由 033 / 040 的 `RoleChanged`、`GateChanged` 帧覆盖；`Repelled` 在 M5。`GroupChanged` 在 M5，本工单忽略。
- MP：服务器 MP 随时间连续恢复，`Status` 只在进入世界、移动、社交扣费后才发（035）。因此 HUD 仍需在两次 `Status` 之间按 `mpRegenPerSec` 插值——**保留** 028 的 `useMpEstimate` 与 `mpStore`：基准一律来自服务器 `Status`（已有的 `rebaseMp`），`recordSpend` 只在"扣费 HTTP 成功"到"随后的 `Status` 到达"之间临时扣减，`Status` 一到即以服务器值重新起算。本工单**不改**这两个文件，只在验收中证明扣费后的 `Status` 在 1 秒内校准 HUD。

### 2.1 事件 → store 的规则（纯函数 `applyRelay`，§4.2）

| 事件 | 条件 | 更新 | 需要的 HTTP 补取 |
|---|---|---|---|
| `Social.InvitationSent(inv)` | `inv.to = 我` | `relations.incoming` 追加（按 `(from, to, subject)` 去重，已存在则替换） | — |
|  | `inv.from = 我` | `relations.outgoing` 追加（同上） | — |
| `Social.InvitationClosed(inv, accepted)` | 我是任一方 | 从 `incoming` / `outgoing` 删除同 `(from, to, subject)` 的条目 | `accepted = true` → 补取 relations + inbox（新好友 / 新成员的会话与圈信息不在事件里） |
| `Social.FriendshipChanged(a, b)` | 我 ∈ {a, b} | — | 补取 relations + inbox（事件不含等级与会话） |
| `Social.CircleChanged(circle)` | 任何收到的 | `circleStore.nearby`：按 id 替换或追加；`Dissolved` → 删除。`relations.circles`：我在 `circle.members` 且未消散 → 按 id 替换或追加；否则删除 | — |
| `Chat.Posted(m, audience)` | 我 ∈ audience | `chatStore.messages` 中**已加载**该会话 → `mergeMessages`（027）；`inbox` 中有该会话 → `last = m`，`unread += max(0, m.seq − (last?.seq ?? 0))`，按 `last.sentAt` 倒序重排 | inbox 中**没有**该会话 → 补取 inbox |
| `Social.GroupChanged`、`World.*` | — | 忽略 | — |

- "补取"不立即并发发请求：同一 100 ms 内的多次补取合并为一次，调用既有 `useSocialSync` / `useNearbyCircles` 返回的 `refresh()`（它们本就把并发请求合并为一次、在途时排队一次）。
- 未读数沿用 025 的定义（含自己的消息）；打开且可见的会话收到新消息后，`useConversation` 在合并后**立即**上报已读（不等下一次轮询）。

### 2.2 兜底与纠错

| 情况 | 行为 |
|---|---|
| 平时 | 三类轮询（relations + inbox、`circle/nearby`、打开会话的 `history`）间隔从 5 / 3 / 3 秒改为 **30 秒**；失败退避沿用 `pollDelayMs`（上限 30 秒） |
| WS 由非 `live` 变为 `live`（首次连接或断线重连） | 立即各刷新一次（三类都刷新；打开会话时 history 也刷新） |
| 页面由隐藏变为可见 | 已有行为：`useVisiblePoll` 立即刷新（不变） |
| 我的位置相对上次 `circle/nearby` 取数时移动 ≥ 4 格 | 立即刷新 nearby（节流：两次之间至少 1 秒）——走进视野的**已有**圈不会产生 `CircleChanged`，只能靠位置触发 |
| 收到无法解析或未知的 `Relay` | 忽略并 `console.warn` 一次（不抛错、不中断帧处理） |

## 3. 允许修改的文件（白名单）

- `frontend/src/infrastructure/contract.ts`（只追加 §4.1 的再导出）
- `frontend/src/pages/world/WorldPage/functions/relay.ts`、`relay.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/hooks/useRelaySync.ts`（新建）
- `frontend/src/pages/world/WorldPage/hooks/useWorldConnection.ts`（只追加可选参数 `onRelay`；其余行为不变）
- `frontend/src/pages/world/WorldPage/hooks/useSocialSync.ts`（只把 `useSocialSync` 的间隔 5000 改为 30000；`useVisiblePoll` 与导出不变）
- `frontend/src/pages/world/WorldPage/hooks/useNearbyCircles.ts`（间隔 3000 → 30000；追加 §2.2 的位置触发）
- `frontend/src/pages/world/WorldPage/hooks/useConversation.ts`（间隔 3000 → 30000；合并推送消息后上报已读）
- `frontend/src/pages/world/WorldPage/index.tsx`（装配：`useRelaySync`、重连刷新）
- `frontend/e2e/m4-relay.spec.ts`（新建）
- `collab/reports/041_rK.md`、`collab/reports/attachments/041/**`

不得修改：`src/generated/**`、契约、后端、`liveReducer.ts`（`Relay` 分支仍返回原状态——store 更新在 `useRelaySync` 中完成，世界状态与社交状态分开）、`useMpEstimate.ts`、`mpStore.ts`、`socialStore.ts` / `chatStore.ts` / `circleStore.ts`（只用其已有的 `get` / `set`）、`wsClient.ts`、其他组件、其他 e2e、`package*.json`、`playwright.config.ts`。现有 `data-testid` 全部保持原义。

## 4. 冻结的类型与签名

### 4.1 `contract.ts` 追加

```ts
export type { Event, SocialEvent, ChatEvent, Relay } from "../generated/ws/models";
```

（若生成名不同，按实际名称再导出为左侧名字，回执列出。）

### 4.2 纯函数（`functions/relay.ts`）

```ts
export type RelayInput = {
  relations: Relations | null;
  inbox: readonly InboxEntry[];
  messages: ReadonlyMap<string, readonly Message[]>;
  nearby: readonly Circle[];
};
export type RelayRefresh = { social: boolean; nearby: boolean };
export type RelayOutcome = {
  relations: Relations | null;            // relations 为 null 时保持 null，并要求 social 补取
  inbox: readonly InboxEntry[];
  messages: ReadonlyMap<string, readonly Message[]>;
  nearby: readonly Circle[];
  refresh: RelayRefresh;
  touchedConversation: string | null;     // Posted 合并进已加载会话时为该会话 id，否则 null
};
/** §2.1 的全部规则；输入不变（返回新对象），未涉及的部分按引用原样返回。 */
export function applyRelay(input: RelayInput, event: Event, me: string): RelayOutcome;
/** 两点之间的欧几里得距离 ≥ tiles；last 为 null 时返回 true。 */
export function movedEnough(last: Pos | null, now: Pos, tiles: number): boolean;
```

### 4.3 钩子

```ts
// hooks/useRelaySync.ts
/** 返回交给 useWorldConnection 的 onRelay；内部读写三个 store，并以 100 ms 合并补取。 */
export function useRelaySync(accountId: string | null,
  refresh: { social: () => void; nearby: () => void }): (event: Event) => void;

// hooks/useWorldConnection.ts（追加可选参数）
export function useWorldConnection(accountId: string | null, onRelay?: (event: Event) => void): (frame: ClientFrame) => void;
```

## 5. 行为规格（vitest）

| # | 函数 | 期望 |
|---|---|---|
| U1 | `applyRelay` · `InvitationSent` | 发给我 → `incoming` 追加；我发出 → `outgoing` 追加；同 `(from, to, subject)` 重复 → 替换不重复；与我无关 → 原样返回 |
| U2 | `InvitationClosed` | 删除匹配条目；`accepted = true` → `refresh.social = true`；`false` → 不补取 |
| U3 | `FriendshipChanged` | 我是一方 → `refresh.social = true`；否则不补取 |
| U4 | `CircleChanged` | 新圈追加到 nearby；同 id 替换；`Dissolved` 从 nearby 与 `relations.circles` 删除；我成为成员 → 加入 `relations.circles`；我不再是成员 → 删除 |
| U5 | `Posted` · 已加载会话 | 合并去重升序；`touchedConversation` = 会话 id；重复 seq 不重复 |
| U6 | `Posted` · 收件箱 | 已有条目：`last` 更新、`unread` 按 seq 差增加、按 `sentAt` 重排；不在收件箱 → `refresh.social = true` |
| U7 | `Posted` · 乱序 | 先收到 seq 5 再收到 seq 4：`unread` 不减、`last` 仍为 seq 5 |
| U8 | 未知 / `GroupChanged` / `World.*` | 原样返回、不补取 |
| U9 | `relations = null` | 任何社交事件都要求 `refresh.social = true`，不抛错 |
| U10 | `movedEnough` | null → true；3.9 格 → false；4.0 格 → true |

## 6. 禁止事项

- 不新增依赖、不手改生成物、不在 `localStorage` / `sessionStorage` 存任何东西。
- 消息正文、圈名等他人文本只作文本节点（沿用 027 / 028）。
- 不改后端与契约；不在 WebSocket 上发送新帧。
- 推送只是加速：任何 store 的最终正确性不得只依赖推送（§2.2 的三条兜底都必须保留）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。浏览器一律用**无头完整 Chromium**（与 027 / 040 相同的入口，去掉三个反节流参数）。`verify.ps1`（038 DONE 后为**八步**，D-029）中 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许原样复跑该步一次；前端构建出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。浏览器回归按 D-030 设置 `AHC_RATE_UNAUTH_PER_MIN=1000`（若 042 已 DONE），回执写明取值。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 U1–U10） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端与 `npm run dev`；`npx playwright test --workers=1 e2e/m4-relay.spec.ts`（两个独立上下文 A、B，随机新账号，1440×900，都在出生点附近；A、B 先经 UI 搭话并接受成为临时好友）：<br>① **安静窗口**：A 打开与 B 的会话、聊天窗展开；之后 30 秒双方都不操作。A 的 `relations`、`inbox`、`circle/nearby`、`history` 各自请求数 **≤ 2**。<br>② **私聊**：A 发一条消息。B（聊天窗折叠）的 `friend-unread` 在 **1 秒内**变为 "✉N"（N 比之前大 1）；B 打开该会话后 1 秒内看到这条消息，角标随之清零。<br>③ **邀请**：A 点「画圈」并确认。B 的 `invitation-prompt[data-subject=ToCircle]` 在 **1 秒内**出现；A 的 `mp-value` 在 HTTP 成功后 **1 秒内**变为与随后 `Status` 帧一致的值（向下取整，允许 ±1 的回蓝差）。<br>④ **圈变化**：B 接受。A 的 `circle-row` 在 **1 秒内**变为 `data-phase=Forming`；A 与 B 的 `visible-circle` 同步变化。<br>⑤ **漏推送纠错**：B 的上下文 `setOffline(true)` 10 秒；期间 A 发一条私聊；B 恢复在线后，在 WS 重新为 `已连接` 起 **3 秒内**看到该消息（重连全量刷新，而不是等 30 秒）。<br>⑥ **位置触发**：B 按住 D 键走出 A 的圈所在视野（> 16 格）再走回；回到视野后 2 秒内 B 的 `visible-circle` 重新出现该圈。 | 全部通过 | 测试输出；每步的"事件发生 → 界面变化"耗时表；A、B 各端点按 30 秒窗口的请求数统计；`rK-relay-unread.png`、`rK-relay-invite.png`、`rK-relay-reconnect.png` |
| A5 | 同一环境运行 `e2e/m3-friends.spec.ts e2e/m3-circles.spec.ts e2e/m3-acceptance.spec.ts e2e/m4-pairing.spec.ts e2e/m4-delegation.spec.ts`，再运行 `e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts`（单 worker） | 全部通过（轮询间隔变长不得让既有用例变慢到超时——若某个既有用例的等待上限本来依赖 3–5 秒轮询，回执列出它现在由推送满足的证据） | 测试输出 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1` | 0（038 DONE 后八步全 0） | 汇总表 |
| A7 | 被覆盖的已提交截图先复制到本工单附件目录，再 `git restore`；`git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- A4 每一步的端到端耗时（以 HTTP 响应或 WS 帧时间为起点，以 DOM 变化为终点）；安静窗口内每个端点的请求时间线。
- 027 / 028 / 040 的 e2e 中原本依赖轮询间隔的等待点逐一列出，说明现在由推送还是由兜底满足。
- `contract.ts` 的实际生成名（若与 §4.1 不同）。

## 9. 已裁定事项

1. **兜底轮询间隔 30 秒**：同意（M4 规划的数值）；正确性由重连全量刷新、恢复可见刷新与"移动 ≥ 4 格后刷新附近的圈"三处保证。
2. **MP**：基线只取服务器值（新的 `Status`），两次 `Status` 之间仍按恢复速度显示估算增长；扣费后的 `Status` 在 1 秒内校正。这是对"只用服务器值"的正确理解——服务器不会每秒推 MP。
## 10. 澄清（v1.1，2026-12-01，D-034）

- 白名单追加 `frontend/e2e/m3-circles.spec.ts`：**只**把第 262 行附近"未受邀"断言的新鲜度屏障改为"D 收到同一圈的 `CircleChanged`"，并追加一次独立真实 `GET social/relations` 核对；其他断言不变，回执贴出 diff。
- 浏览器回归按 D-030 设 `AHC_RATE_UNAUTH_PER_MIN=1000`。

## 11. 澄清（v1.2，2026-12-01，D-035）

- 修正 MP 重复扣减：`mpStore.recordSpend(cost, sentAtMs)`——基准时间不早于请求发出时刻时不再记账。白名单追加 `shared/stores/mpStore.ts`（只改 `recordSpend`）、`CircleDrawDialog.tsx` / `AcquaintPicker.tsx` / `useConversation.ts`（只改调用处），以及追加两个单元用例的测试文件。新 T 上 A1–A7 全部重跑。

## 12. 澄清（v1.3，2026-12-01，D-036）

- A3 以同一 T 的 A6 第七步为证据。
- A4⑤：先完成原生 WS 关闭握手再 `setOffline(true)`，其余断言与门槛不变。
- A5：`m3-acceptance` 的探针遇 429 时按 `retryAfterMs` 重试一次；回执给出页面自身的每账号请求速率峰值，页面自身若会触发 429 则标 BLOCKED。白名单追加 `frontend/e2e/m3-acceptance.spec.ts`（只改该探针的 429 重试）。
