# 040 · 托管切换、闸门横幅、Monitor 模式与 Agent 角色渲染（前端 + 网关一处补帧）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | fe-world（另含 be-realtime 一处补帧，见 §2.4） |
| 依赖 | 032 ✔（`POST world/delegation` → `AgentGate`、`Welcome.gate` / `GateChanged`）；033 ✔（托管给 Agent 时所有标签页为 `Monitor`、`RoleChanged`、`Controller.Agent(hp)`、人类穿越 403 `delegatedToAgent`、§9 第 1 条的"不在世界中不能发消息"）；034 ✔（`world/move-to`，e2e 用）；039 ✔（"我的 Agent"页与配对流程）；**035 DONE 之后领取**（本工单 §2.4 改 `Gateway.scala`，035 也改它） |
| 契约 | 不改 HTTP 与 WS 契约（只用已有帧与端点） |
| 版本 | v1（2026-12-01）。**035 DONE 之前不得领取**（共用 `Gateway.scala`） |

## 1. 目标

人类在世界页把自己的角色在"人类 / Agent"之间切换托管；托管给 Agent 时本页变为 **Monitor**（不能用键盘、穿越与大地图穿越，镜头跟随自己的角色，侧栏照常可用），并用横幅说明 Agent 当前为什么不能行动；Agent 控制的角色（包括自己的）用紫粉色绘制并显示 HP 条。切回人类后第一个标签页恢复为 Pilot。

## 2. 背景与已定规则

- README §2.2（操控权、闸门三条件、90 秒宽限、后台标签页算在场）、§2.3（HP 只在 `Controller.Agent`；人类"不可攻击"）、§2.7（颜色）、§7.8（`Welcome`、`RoleChanged`、`GateChanged`）、§11.1（布局）；D-021、D-024（`move-to` 只给 Agent）、033 §9。
- **已有行为（不改）**：`usePilotMovement` 只在 `role === "Pilot"` 时响应 WASD；`BigMapOverlay` 只在 `Pilot` 时允许穿越确认；`Occupied` 时整页 `inert` 并显示 `OccupiedNotice`。**`Monitor` 不是 `Occupied`**：Monitor 页不 `inert`、不显示接管对话框，侧栏、聊天窗、圈与好友操作照常可用（服务端按凭证与托管判定）。
- **托管状态的来源**：`liveWorldStore.gate.presence.delegation`（`Welcome.gate`、`GateChanged` 都携带）。切换后以 `POST world/delegation` 的响应（`AgentGate`）立即更新 `gate`，随后的 `GateChanged` / `RoleChanged` 帧照常覆盖。
- **阻断原因的中文**（`GateBanner`，只在托管 = Agent 且 `blockers` 非空时显示）：

| `Blocker` | 横幅文字 |
|---|---|
| `AgentOffline` | Agent 未连接：超过 60 秒没有收到它的请求。让它运行 `ahc wait-gate` 或任意命令即可恢复。 |
| `NoWorldPage` | 没有打开的世界页：关闭最后一页 90 秒后 Agent 会暂停。（本页打开时通常不会出现） |
| `HumanControl` | 已切回人类托管，Agent 暂停。 |

  多个原因同时存在时逐行列出，顺序同 `blockers`。托管 = 人类时不显示横幅（`HumanControl` 是常态）。
- **Monitor 下的聊天**（033 §9 第 1 条）：托管 = Agent 且自己的角色不在世界中（`self === null` 或 `gate.blockers` 非空）时，聊天输入区只读，提示"角色由 Agent 托管且不在世界中；切回人类即可发言"。若发送仍返回 `Conflict("notInWorld")`，显示同一提示（覆盖 027 的通用文案）。
- **HUD**：`PlayerCardHud` 的模式行：托管 = 人类 → "● 人类模式"（橙）；托管 = Agent → "● Agent 托管"（紫粉）。HP：自己的 `self.avatar.controller.kind === "Agent"` → 显示 HP 条 `hp/hpMax`（`palette.hp`）；否则保留"HP 不可攻击"。
- **画布**：自己的角色（画布中心方块）按自己的 `controller` 着色（Agent → `palette.agent`，Human → `palette.human`）；其他角色已按 `controller` 着色（`WorldRenderer.setAvatars`），本工单追加 Agent 角色头顶的 HP 条（宽 1 格、高 0.15 格，底色 `palette.paperDeep`、填充 `palette.hp`，按 `hp / hpMax`）。画布另附 `sr-only` 列表 `visible-avatars`（含自己），供 e2e 断言。

### 2.1 托管切换控件

- `ActionBar` 新增按钮 `delegation-toggle`：托管 = 人类时文字"交给 Agent"，托管 = Agent 时"切回人类"。仅在已登录、连接为 `live`、且 `gate !== null` 时可用；提交期间禁用。点击 → `POST world/delegation {delegation: "Agent" | "Human"}`；成功以响应更新 `gate`；失败在按钮旁显示 `delegationErrorText`（§4.3）。
- **未配对时**：仍允许切换（服务端不要求配对）；横幅将显示 `AgentOffline`，并在横幅末尾附链接"去配对 Agent"（`/me/agent`）。
- **Monitor 下的动作栏**：搭话、画圈、大地图穿越在 Monitor 下禁用，`title` = "角色由 Agent 托管"（替换 027 / 028 中把 Monitor 当作"已在另一个窗口游玩"的文案）；聊天窗、好友与圈的侧栏操作不受影响。

### 2.2 Monitor 的镜头

- 镜头中心 = 自己角色的服务器位置（`self.avatar.pos`）。Monitor 下不做客户端预测：`applyServerFrame` 在 `connection.role !== "Pilot"` 时让 `Status` **总是**覆盖 `localPos`（Pilot 时保持原逻辑 `localPos ?? self.pos`）。
- 托管给 Agent 且角色不在世界中（`self === null`）时，镜头停在最后已知位置，画布中心不画自己的方块，状态行显示"角色不在世界中"。

### 2.3 角色切换帧

- `RoleChanged(Monitor)` / `RoleChanged(Pilot)` / `RoleChanged(Occupied)` 已由 `liveReducer` 处理；本工单只保证：由 Monitor 变 Pilot 时 `localPos` 以当前 `self.avatar.pos` 重新起算（避免沿用旧镜头位置造成第一步被纠正）。

### 2.4 网关补帧：Monitor 页收到自己角色的位置（后端，一处）

现状：`Gateway.rosters` 每个周期给每个连接发 `Roster`（**排除自己**），自己的 `Status` 只在本页 Pilot 的 `Step` 成功或 033 的入场时发送。Agent 经 034 的服务器推进行走时，Monitor 页收不到自己的新位置，镜头无法跟随。

补充：在 `rosters` 的同一周期里，对角色为 `Monitor` 的连接，若该账号角色的位置（或 `controller`）与上次发给这个连接的不同，追加发送一次 `Status(selfStatus)`。只用已有的 `ServerFrame.Status`，不改契约；Pilot / Occupied 连接行为不变。

## 3. 允许修改的文件（白名单）

- `frontend/src/infrastructure/contract.ts`（只追加 §4.1）
- `frontend/src/infrastructure/pixi/WorldRenderer.ts`（追加自己方块的颜色参数与 Agent 的 HP 条；现有方法行为不变）
- `frontend/src/pages/world/WorldPage/functions/delegation.ts`、`delegation.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/functions/liveReducer.ts`、`liveReducer.test.ts`（只改 §2.2 的 `Status` 分支与 §2.3，追加用例）
- `frontend/src/pages/world/WorldPage/components/GateBanner.tsx`（新建）、`ActionBar.tsx`（托管按钮与 Monitor 文案）、`PlayerCardHud.tsx`（模式行与 HP 条）、`WorldViewport.tsx`（自己的颜色、HP 条、`visible-avatars`）、`ChatDock.tsx`（只加 §2 的 Monitor 只读提示）、`BigMapOverlay.tsx`（只改 Monitor 下的禁用文案）
- `frontend/src/pages/world/WorldPage/index.tsx`（装配）
- `frontend/e2e/m4-delegation.spec.ts`（新建）
- `backend/src/main/scala/ahc/services/realtime/api/Gateway.scala`（**只**加 §2.4 的 Monitor `Status` 补帧）、`backend/src/test/scala/ahc/services/realtime/GatewaySpec.scala` 或 `AgentAvatarSpec.scala`（只追加 §5 的 B1–B2）
- `collab/reports/040_rK.md`、`collab/reports/attachments/040/**`

不得修改：`src/generated/**`、契约、`usePilotMovement.ts`、`useBigMapHotkey.ts`、`liveWorldStore.ts`、`socialStore.ts` / `chatStore.ts` / `circleStore.ts` / `mpStore.ts`、`theme.ts`、`OccupiedNotice.tsx`、其他 e2e、`package*.json`、`playwright.config.ts`、后端其他文件。现有 `data-testid` 全部保持原义（`hp-immune`、`mp-value`、`connection-state`、`occupied-notice` 等）。

## 4. 冻结的类型与签名

### 4.1 `contract.ts` 追加

```ts
export type { Presence, DelegationRequest, ActorKind, Controller } from "../generated/models";
export {
  postApiV1WorldDelegationBody as DelegationRequestSchema,
  postApiV1WorldDelegation200Response as AgentGateSchema,
} from "../generated/validators";
```

（若某个生成名与上表不同，按实际名称再导出为左侧名字，回执列出。）

### 4.2 纯函数（`functions/delegation.ts`）

```ts
export type DelegationView = { delegation: "Human" | "Agent"; blockers: readonly Blocker[] };
/** gate 为 null → null。 */
export function delegationView(gate: AgentGate | null): DelegationView | null;
/** 按 §2 表格把 blockers 映射为中文行；托管 = Human 时返回 []。 */
export function gateBannerLines(view: DelegationView | null): string[];
/** "交给 Agent" / "切回人类"；view 为 null → null。 */
export function toggleLabel(view: DelegationView | null): string | null;
export function nextDelegation(view: DelegationView): "Human" | "Agent";
/** 托管 = Agent 且（self 为 null 或 blockers 非空）→ true。 */
export function agentAwayFromWorld(view: DelegationView | null, selfInWorld: boolean): boolean;
/** 自己 / 他人方块的颜色与 HP 比例：Agent → { color: palette.agent, hpRatio }；Human → { color: palette.human, hpRatio: null }。 */
export function avatarLook(controller: Controller, hpMax: number): { color: string; hpRatio: number | null };
```

### 4.3 文案

`delegationErrorText(failure)`：`Unauthenticated` → "登录已失效，请重新登录"；`Forbidden("humanOnly")` → "只能在浏览器中切换"；其他 → "网络或服务器异常，请稍后再试"。

### 4.4 新增 `data-testid`

| testid | 位置 / 含义 |
|---|---|
| `delegation-toggle`、`delegation-error` | 动作栏托管按钮与错误 |
| `gate-banner`（`data-blockers`，逗号分隔）、`gate-banner-line`、`gate-banner-pair-link` | 闸门横幅 |
| `mode-label`（`data-delegation`）、`hp-bar`、`hp-value` | HUD 模式行与 HP 条（`hp-immune` 在 Human 时保留） |
| `visible-avatars`（`sr-only` 列表）、`visible-avatar`（`data-account`、`data-controller` ∈ Human / Agent、`data-hp`、`data-self` ∈ true / false） | 画布上画出的角色 |
| `monitor-away` | Monitor 且角色不在世界中的状态行 |
| `chat-readonly` 沿用；新增原因文字见 §2 | 聊天窗 |

## 5. 行为规格

**单元测试（vitest）**

| # | 函数 | 期望 |
|---|---|---|
| U1 | `delegationView`、`toggleLabel`、`nextDelegation` | null → null；Human → "交给 Agent"、下一步 Agent；Agent → "切回人类"、下一步 Human |
| U2 | `gateBannerLines` | Human → []；Agent + `[AgentOffline]` → 1 行；Agent + `[NoWorldPage, AgentOffline]` → 2 行按序；Agent + [] → [] |
| U3 | `agentAwayFromWorld` | Human → false；Agent + self 在 + [] → false；Agent + self null → true；Agent + `[AgentOffline]` → true |
| U4 | `avatarLook` | Agent(hp 70, max 100) → agent 色、0.7；Human → human 色、null；hp 超界被夹到 [0, 1] |
| U5 | `applyServerFrame`（追加） | Monitor 下连续两个 `Status` 都覆盖 `localPos`；Pilot 下仍只在 `localPos` 为 null 时取 `Status`；`RoleChanged(Pilot)` 后 `localPos` = 当前 `self.avatar.pos` |
| U6 | `delegationErrorText` | 三条映射 |

**后端（追加到 `GatewaySpec` 或 `AgentAvatarSpec`）**

| # | 场景 | 期望 |
|---|---|---|
| B1 | 托管给 Agent、闸门开、角色在世界中，页面为 Monitor；`world.advance` 让角色移动两次 | Monitor 页在随后两个 roster 周期内各收到一个 `Status`，位置与 world 一致；位置不变的周期**不**发 `Status` |
| B2 | 同一账号另有 Pilot 页（托管 = Human） | Pilot 页的帧序列与本工单之前完全相同（不额外收到 `Status`） |

## 6. 禁止事项

- 不改契约与生成物；不在 WS 上发送新帧类型；不用零距离 `Step` 或任何移动帧刷新位置。
- Monitor 页不得发送 `Step`、`TakeOver` 或调用 `world/teleport`；不得在前端绕过服务端的托管判定（按钮禁用只是提示）。
- 不在 `localStorage` / `sessionStorage` 存任何东西；不实现 041（用 `Relay` 取代轮询）与驱赶。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。浏览器一律**无头完整 Chromium**（与 027 / 028 / 039 相同的入口与参数）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 与 D-023 允许在同一 T、新空库上原样复跑该步一次再续跑；最后一步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile`；`sbt "testOnly ahc.services.realtime.*"` | 0；全部通过，含 B1–B2 与既有用例 | 用例名 |
| A2 | `cd frontend; npm ci`；`npm run typecheck`；`npm test` | 0；锁文件不变；全部通过，含 U1–U6 | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端与 `npm run dev`；`npx playwright test --workers=1 e2e/m4-delegation.spec.ts`（一个人类浏览器上下文 H，1440×900；一个**无 Cookie** 的请求上下文 T 扮演 Agent）：<br>① H 注册并进入世界：`mode-label[data-delegation=Human]`、`hp-immune` 可见、`gate-banner` 不存在；按住 D 1 秒，`minimap-coords` 变化（Pilot）。<br>② H 打开"我的 Agent"页生成配对码，T 用 `POST identity/agent/pair` 换得凭证（不进入页面）；H 回到世界页。<br>③ H 点 `delegation-toggle`："交给 Agent"：1 秒内 `mode-label[data-delegation=Agent]`；`connection-state` 仍为已连接且**没有** `occupied-notice`；`gate-banner[data-blockers*=AgentOffline]` 出现并含 `gate-banner-pair-link`；`monitor-away` 可见；按住 D 1 秒，`minimap-coords` 不变；大地图中 `teleport-confirm` 禁用；聊天输入区（若有打开的会话）显示"角色由 Agent 托管且不在世界中；切回人类即可发言"。<br>④ T 调 `GET agent/gate`（Bearer）：H 的 `gate-banner` 在 2 秒内消失；`visible-avatar[data-self=true][data-controller=Agent]` 出现、`data-hp` 为 100；HUD 出现 `hp-bar` 与 `hp-value` = "100/100"，`hp-immune` 消失；`monitor-away` 消失。<br>⑤ T 调 `POST world/move-to` 到视野内东侧可走格（起点按 D-027 的做法先确认路线可走；必要时 ② 之前由 H 在人类托管下穿越到 (61,32)，目标 (66,32)）：H 的 `minimap-coords` 在 `arriveAt` 之后 1 秒内等于目标格；期间至少 3 次读到不同的中间坐标（镜头跟随）。<br>⑥ T 静默 65 秒：H 的 `gate-banner[data-blockers*=AgentOffline]` 再次出现，`visible-avatar[data-self=true]` 消失、`monitor-away` 出现。<br>⑦ H 点 `delegation-toggle`："切回人类"：1 秒内 `mode-label[data-delegation=Human]`、横幅消失、`hp-immune` 可见；按住 D 1 秒，`minimap-coords` 变化（Pilot 恢复）；T 调 `GET identity/me` 仍 200、调 `profile/directory` 得 423 `HumanControl`。 | 全部通过 | 测试输出；`rK-human.png`（①）、`rK-monitor-offline.png`（③）、`rK-agent-in-world.png`（④，自己紫粉色方块与 HUD HP 条）、`rK-walking.png`（⑤）、`rK-back-to-human.png`（⑦）；⑤ 的坐标—时间表 |
| A5 | 同一环境运行 `e2e/m0-world.spec.ts e2e/m1-walk.spec.ts e2e/m1-ws.spec.ts e2e/m3-friends.spec.ts e2e/m3-circles.spec.ts e2e/m4-pairing.spec.ts`（单 worker） | 全部通过 | 测试输出 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | 被覆盖的截图先复制到本工单附件目录，再 `git restore`；`git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明；`contract.ts` 的实际生成名（若与 §4.1 不同）。
- §2.4 补帧的实现位置与 B1 / B2 的帧序列；A4 ⑤ 的坐标—时间表（与 `arriveAt` 对照）。
- `m1-presence`（有头）不在本工单运行；043 会在独立桌面回归。

## 9. 已裁定事项

1. **网关的 Monitor `Status` 补发留在本工单**（每个 Roster 周期，对自身位置或控制者有变化的 Monitor 连接发 `Status`；用已有帧、不改契约）：同意。因为与 035 共用 `Gateway.scala`，**035 DONE 之后才可领取**。
2. **未配对时也允许切换为 Agent 托管**：同意；`GateBanner` 显示"去配对 Agent"链接（指向 039 的页面）。
3. **Monitor 下禁用搭话与画圈，保留聊天与邀请回应**：同意——搭话与画圈是"角色的动作"，由 Agent 执行；聊天与回应是人类本人的社交行为（凭证标签为"人类"），仍受 026 / 033 的"须在世界中"规则约束。
## 10. 澄清（v1.1，2026-12-01，D-032）

- 白名单追加 `backend/src/test/scala/ahc/services/realtime/AgentAvatarSpec.scala` 的 L8：**只**把"无 `Status` 帧"的观测窗口截止到合法穿越之前（以禁止命令处理完后的 `GateChanged` 帧为截止点）；其余断言不变，回执贴出 diff。
