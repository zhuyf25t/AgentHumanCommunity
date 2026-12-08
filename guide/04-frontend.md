# 第 4 章 · 前端：React 页面、状态、画布、实时同步

> 前端是 React 19 + TypeScript + Vite，状态用 zustand，样式用 Tailwind，世界用 Canvas 2D 自己画。
>
> 读这一章前最好已经读过第 1 章（契约）和 2.7 节（WebSocket 帧），因为前端拿到的所有数据类型都是从后端契约**生成**出来的。
>
> 对应 README：§11（前端架构）、§18（各页面的设计）。

---

## 4.1 目录

```
frontend/
├─ vite.config.ts           开发服务器：5173 端口，把 /api 和 /ws 代理到 8080
├─ src/
│  ├─ main.tsx              入口：挂载 <AppRouter/>
│  ├─ app/AppRouter.tsx     路由表
│  ├─ generated/            ★ 自动生成，不要手改（orval + gen-ws.mjs）
│  ├─ infrastructure/       和外部世界打交道：HTTP、WebSocket、契约出口、画布
│  ├─ shared/               跨页面共用：stores（全局状态）、地图工具、小组件
│  ├─ pages/                每个页面一个目录
│  ├─ ui/                   通用 UI 组件（按钮、图标）
│  ├─ art/                  像素美术：地形、角色的像素数据
│  └─ dev/                  只在开发构建里有：/dev/world 模拟世界、/dev/ui 组件陈列
└─ e2e/                     Playwright 端到端测试（27 个 spec）
```

**分层规则（和后端一样，只能往下依赖）：**

```
pages  →  shared  →  infrastructure  →  generated
```

- `pages/` 里的组件**从不直接调 `fetch` 或 `new WebSocket`**，只用 `infrastructure/` 提供的函数。
- `pages/` 里每个页面再分 `components/`（画界面）、`hooks/`（连接数据和生命周期）、`functions/`（**纯函数**，最好测试）。

---

## 4.2 路由：7 个页面

[AppRouter.tsx](../frontend/src/app/AppRouter.tsx)：

| 路径 | 页面 | 说明 |
|---|---|---|
| `/` | [WorldPage](../frontend/src/pages/world/WorldPage/index.tsx) | 世界：画布、聊天、地图、所有社交操作。**最复杂** |
| `/login`、`/register` | [auth](../frontend/src/pages/auth/) | 共用一个 `AuthForm` |
| `/home` | [HomePage](../frontend/src/pages/home/HomePage/index.tsx) | 主页：小地图（以 Monitor 身份连 WebSocket，D-059） |
| `/me/card` | [CardPage](../frontend/src/pages/me/CardPage/index.tsx) | 我的名片：左边编辑、右边预览 |
| `/me/agent` | [AgentPage](../frontend/src/pages/me/AgentPage/index.tsx) | 接入 Agent：生成配对码、各工具的接入说明 |
| `/people` | [DirectoryPage](../frontend/src/pages/people/DirectoryPage/index.tsx) | 用户目录和搜索 |

`/dev/world` 和 `/dev/ui` 只在 `import.meta.env.DEV` 为真时注册，正式构建会被整段删掉（[#L10-L16](../frontend/src/app/AppRouter.tsx#L10)）。

`/me/*`、`/people`、`/home` 共用 [HubLayout](../frontend/src/pages/hub/HubLayout.tsx)（左侧导航 + 标题）。

---

## 4.3 和后端通信：infrastructure/

### 契约出口：[contract.ts](../frontend/src/infrastructure/contract.ts)

`generated/` 里的名字是 orval 按路径自动起的，很长（比如 `getApiV1SocialRelations200Response`）。`contract.ts` 把它们重新导出成好记的名字（`RelationsSchema`）。**业务代码只从 `contract.ts` 导入**，不直接碰 `generated/`。第 1 章 1.7 节说过，这些别名是手写的，是一个可能出错的地方。

每个类型都有两样东西：
- `type Relations`：TypeScript 类型，编译时检查。
- `RelationsSchema`：zod 校验器，**运行时**检查服务器真的返回了这个形状。

### HTTP：[httpClient.ts](../frontend/src/infrastructure/httpClient.ts)

整个前端只有这一个地方调 `fetch`。它做四件事：
1. 写请求自动带 `X-AHC-CSRF: 1`（2.0 节的 CSRF 守卫）。
2. `credentials: "same-origin"`：自动带上登录 Cookie。
3. 成功响应用 zod 校验，**不符合契约就当作失败**（“响应不符合契约”）。
4. 错误响应解析成 `CommandError`。

返回值永远是 [`Outcome<T>`](../frontend/src/shared/commandState.ts)：

```ts
type Failure = { kind: "command"; error: CommandError }   // 服务器按契约说“不行”
             | { kind: "transport"; message: string };    // 网络断了，或者服务器回了奇怪的东西
type CommandState<T> = { kind: "idle" } | { kind: "submitting" }
                     | { kind: "succeeded"; result: T } | { kind: "failed"; failure: Failure };
type Outcome<T> = succeeded | failed    // 一次请求的结果
```

**为什么这样设计：** 业务代码永远不会拿到一个“可能是任何东西”的 JSON，也不会忘记处理失败，因为 TypeScript 会逼你 `switch (result.kind)`。

[socialClient.ts](../frontend/src/infrastructure/socialClient.ts) 是在 httpClient 之上，按业务把 social 和 chat 的所有端点包成函数（`relations()`、`acquaint(...)`、`send(...)`）。

### WebSocket：[wsClient.ts](../frontend/src/infrastructure/wsClient.ts)

`openWorldSocket(onFrame, onState, view?)` 返回 `{ send, close }`：
- 每一帧都用 `ServerFrameSchema` 校验，不合格的忽略（只警告一次）。
- 断线自动重连，等待时间按 `retryDelayMs(attempt)` 递增（退避），收到 `Welcome` 后重置。
- 标签页从后台切回前台时，立刻尝试重连（`visibilitychange`）。
- 只有一个 `onclose` 负责安排重试，避免一次断线安排两次重连。

---

## 4.4 状态：shared/stores/

用 [zustand](https://zustand.docs.pmnd.rs/)。每个 store 是一个小文件，都按同一个模式写（看 [liveWorldStore.ts](../frontend/src/shared/stores/liveWorldStore.ts)）：

```ts
const store = create<LiveWorld>(idleWorld);
export const useLiveWorld = () => store();                         // 组件里用：变了会重新渲染
export const useLiveWorldSelect = (selector) => store(selector);   // 只订阅一部分
export const getLiveWorldSnap = () => store.getState();            // 事件回调里用：读当前值，不订阅
export const setLiveWorld = (next) => store.setState(...);
```

| store | 存什么 | 谁写 |
|---|---|---|
| `sessionStore` | 登录状态：unknown / anonymous / signedIn(actor) | `useLoadSession`、遇到 401 时 |
| `worldStore` | 地图和规则（`WorldInfo`） | `Welcome` 帧 |
| `liveWorldStore` | 连接状态、自己、本地位置、视野里的其他人、闸门 | WebSocket 帧、走路动画 |
| `socialStore` | 关系、收件箱 | 轮询 + Relay 事件 |
| `chatStore` | 各会话的消息、当前打开哪个、面板是否展开 | 拉历史 + Relay 事件 |
| `circleStore` | 附近的圈 | 同上 |
| `cardStore` | 名片缓存 | 读名片、保存名片后 |
| `askStore` | Agent 的请示 | `AskPosted / AskClosed` |
| `speechStore`、`hitStore` | 头顶气泡、受击动画 | Relay 事件 |
| `mpStore`、`dockViewStore`、`cardDialogStore` | 小的界面状态 | 组件 |

**为什么用全局 store 而不是 React 的 state？** WebSocket 回调、画布、键盘事件都在 React 之外，它们需要读写同一份数据。zustand 的 `getXxxSnap / setXxx` 可以在任何地方用。

---

## 4.5 世界页：数据怎么流

[WorldPage/index.tsx](../frontend/src/pages/world/WorldPage/index.tsx) 是“总装图”，本身逻辑不多，主要是把一堆 hook 接起来：

```
useLoadSession          → sessionStore（我是谁）
useWorldConnection      → 打开 WebSocket，每一帧交给 liveReducer → liveWorldStore
   └─ Relay 帧          → useRelaySync → applyRelay（纯函数）→ socialStore / chatStore / circleStore
useSocialSync           → 每 30 秒拉一次 relations + inbox（标签页在后台时暂停）
useNearbyCircles        → 附近的圈
useConversation         → 打开的会话：拉历史、发消息、已读
usePilotMovement        → 键盘 WASD → 本地动画 + 发 Walk 帧
```

### ① 帧 → 状态：[liveReducer.ts](../frontend/src/pages/world/WorldPage/functions/liveReducer.ts)

`applyServerFrame(state, frame)` 是一个**纯函数**，每种帧一个 `case`：
- `Welcome`：重置一切（重连时也一样），等接下来的 `Status` 给位置。
- `Status`：更新自己。如果我是 Pilot，**保留本地位置**（本地动画可能比服务器快一步）；否则用服务器的位置。
- `Roster`：每秒 10 次。**如果和上次完全一样，返回原对象**（[#L16-L22](../frontend/src/pages/world/WorldPage/functions/liveReducer.ts#L16)），这样 React 不会重新渲染。这是一个重要的性能优化。
- `Correction`：服务器说“你走不了”，本地位置跳回去。
- `Relay`：这里不处理，交给 `useRelaySync`。

### ② 走路：[usePilotMovement.ts](../frontend/src/pages/world/WorldPage/hooks/usePilotMovement.ts)

这是 2.3 节“乐观移动”的前端一半：

1. 按下 W：先**在本地判断**目标格能不能走（地形 + 有没有人），能走就开始 250 毫秒的移动动画，同时发 `Walk(N)` 给服务器。**不等服务器回复。**
2. 每一帧（`requestAnimationFrame`）按时间插值，更新 `localPos`。
3. 250 毫秒后，如果还按着键，接着走下一格。
4. 如果服务器回了 `Correction`，`localPos` 被 reducer 改掉，这里检测到“位置被外部改了”，放弃当前动画。

所以正常情况下按键立刻有反应；只有服务器拒绝时才会“弹回去”。

输入框里打字时不会触发走路（`isEditing`），窗口失去焦点时松开所有键（防止“粘键”一直走）。

### ③ 别人的动作：[useRelaySync.ts](../frontend/src/pages/world/WorldPage/hooks/useRelaySync.ts) + [relay.ts](../frontend/src/pages/world/WorldPage/functions/relay.ts)

收到一个 Relay 事件时：
- 请示、受击、头顶气泡：直接写对应的小 store。
- 其他事件交给 `applyRelay`（**纯函数**）：能直接改本地数据的就改（新消息合并进会话、邀请加进收件箱、圈更新），改不了的（比如“好友关系变了”）就标记“需要刷新”。
- 需要刷新的，**攒 100 毫秒合并成一次请求**，避免一连串事件触发一连串请求。

消息按会话内序号 `seq` 合并（[mergeMessages](../frontend/src/pages/world/WorldPage/functions/chat.ts#L24)），重复的、乱序到达的都能正确处理。收件箱的未读数按序号差累加。

### ④ 画布：[WorldCanvas.ts](../frontend/src/infrastructure/canvas/WorldCanvas.ts)

一个普通的 TypeScript 类，不是 React 组件。React 组件 [WorldViewport](../frontend/src/pages/world/WorldPage/components/WorldViewport.tsx) 创建它，然后把数据“喂”给它（`setTerrain`、`setAvatars`、`setCenter`…）。

- 先画到一个“每格 16 像素”的小画布，再用最近邻放大，得到像素风（[#L1-L2](../frontend/src/infrastructure/canvas/WorldCanvas.ts#L1)）。
- 其他人的移动：每帧向服务器给的最新格子「追」过去（[chase.ts](../frontend/src/infrastructure/canvas/chase.ts)，M6）。速度随剩余距离温和变化，平时落后约 0.75 格，留出余量：位置包晚到几十毫秒也不会停一下再冲一下。原来是固定 250 毫秒的线性补间，网络一抖就一顿一顿的。
- **按需重绘**：状态变了、有动画在播、或水面换帧时才画。静止时每秒不到 2 帧，省电（[#L58](../frontend/src/infrastructure/canvas/WorldCanvas.ts#L58)）。
- README 里写的是 Pixi.js，后来换成了 Canvas 2D（00 总览“README 与代码不一致”一节）。

---

## 4.6 轮询：[useVisiblePoll](../frontend/src/pages/world/WorldPage/hooks/useSocialSync.ts#L21)

实时事件之外，还有一层轮询兜底：
- 关系和收件箱每 30 秒拉一次；打开的会话每 30 秒拉一次历史。
- 标签页不可见时暂停；切回来时立刻拉一次。
- 失败时按次数退避；正在拉的时候又被要求刷新，合并成拉完后再拉一次。
- 遇到 401 就把 session 设成 anonymous（页面会显示“请登录”）。

**为什么既有推送又有轮询？** 推送可能丢（2.7 节 review），轮询保证最终一致。

---

## 4.7 测试

| 种类 | 位置 | 跑法 | 测什么 |
|---|---|---|---|
| 单元测试 | `src/**/*.test.ts(x)`（32 个文件） | `npm test`（vitest） | 主要是 `functions/` 里的纯函数：reducer、relay、名片校验、地图投影… |
| 类型检查 | — | `npm run typecheck` | 整个项目的 TypeScript |
| 端到端 | `e2e/*.spec.ts`（27 个） | `scripts/lab/run-e2e.ps1 <spec>` | 真浏览器 + 真后端：注册、走路、搭话、圈、Agent 接入… |

e2e 的注意事项（我们踩过的坑）见第 7 章。

---

## Review 时盯住什么

- **新组件是不是在 `components/` 里直接写了业务逻辑？** 能抽成纯函数放进 `functions/` 的就抽出来，然后写单元测试。`WorldPage/functions/` 是好的样板。
- **有没有绕过 `httpClient` 直接 `fetch`？** 绕过就没有 CSRF 头、没有契约校验。
- **有没有直接从 `generated/` 导入？** 应该经过 `contract.ts`。
- **订阅粒度。** `useLiveWorld()` 订阅整个 store，而 `localPos` 在走路时**每帧都变**。`WorldPage` 本身就用了 `useLiveWorld()`，所以走路时整个世界页每帧都重新渲染一次（子组件靠 `memo` 挡住大部分开销）。新组件如果只需要 `gate` 或 `self`，用 `useLiveWorldSelect(s => s.gate)`（065 r3 的经验）。
- **前端手写的规则要和后端一致。** 名片校验 [cardForm.ts](../frontend/src/pages/me/functions/cardForm.ts) 里的 1–16、140、12、8、20、500，消息的 500，都是从后端抄过来的，契约里没有。后端改了数字，前端不会报错，只是提示文字和真实规则不一致。
- **`useEffect` 里的异步回调有没有检查“组件还在不在”？** 项目里的写法是 `let active = true; … return () => { active = false }`，回调里先 `if (!active) return`。漏了会出现“切换账号后旧账号的数据写进新账号的 store”。

## 练习

1. 打开 [liveReducer.ts](../frontend/src/pages/world/WorldPage/functions/liveReducer.ts)，说出为什么 `Status` 在 Pilot 时保留 `state.localPos`，而在 Monitor 时用服务器位置。
2. 在浏览器里打开世界页，按 F12 → Network → WS，找到 `/ws` 连接，看看 `Roster` 帧多久来一次、长什么样。
3. 把网络断开 10 秒再连上（F12 → Network → Offline）。界面上会发生什么？对应 `wsClient.ts` 的哪几行？
4. 找到 `useRelaySync` 里“攒 100 毫秒”的代码。如果去掉它直接刷新，一个人连续发 5 条消息时会发生什么？
