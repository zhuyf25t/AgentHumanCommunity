# 049 · Agent 身体模式与 `agent/wait`·`look`·`act`·`history`（含分级唤醒与 `Digest`）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5 |
| 层-模块 | be-agent（含 world 的身体模式）+ ct |
| 依赖 | 048 DONE（需要它的按格移动、`Vision.visible`、`world/move-to` 的 H A 版本、新的 `AvatarView` / `SelfStatus`） |
| 版本 | v1.1（2026-12-01：回应 r1 BLOCKED，§3 增补路由标签、工具清单、路由器、契约测试、M4 e2e 与 CLI 测试，并加一条通用的最小改动条款） |

## 1. 目标

Agent 设定一次身体模式，角色就由服务器持续行动；Agent 只通过 `agent/wait` 在需要判断时醒来，看到的是**列表**（没有 UUID、哈希与地图），用一个 `agent/act` 端点完成所有动作。

## 2. 背景

- 规则与冻结类型：README **§18.3**（类型、端点、身体模式表、工具清单）与 **§18.10**（分级唤醒、`Digest`）。决策 D-050、D-057。
- 本工单删除 `agent/observe`、`Observation`、`ViewGrid`、`NearbyPlayer`、`Encounter`、`EncounterSeq`。
- `MeBrief.place` 本工单**一律为 `None`**（地标数据放到以后的工单）。`AgentAction.Ask` 与 `AgentEvent.Answered` 的类型本工单就加入契约，但 `Ask` 暂时返回 `Invalid("action", "not yet")`（行为在 054）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/agent/**`、`backend/src/test/scala/ahc/services/agent/**`
- `backend/src/main/scala/ahc/services/world/**`、`backend/src/test/scala/ahc/services/world/**`（身体模式的推进；删除遭遇）
- `backend/src/main/scala/ahc/services/chat/api/**`、`backend/src/main/scala/ahc/services/social/api/**` 及对应测试（**只新增**供 agent 模块使用的只读查询，例如「某会话中序号大于 n 的消息」「我的待处理邀请」；不改已有行为）
- `backend/src/main/scala/ahc/ContractExport.scala`、`backend/src/main/scala/ahc/Main.scala`（仅装配）
- `backend/src/test/**` 中仅因本工单删除的类型而需适配的测试（回执逐个列出）
- `contract/**`、`agent-skill/tools.json`、`frontend/src/generated/**`（重新导出 / 生成）
- `agent-skill/test/**`（仅当旧测试引用 `agent.observe` 而失败时做最小适配；CLI 新命令在 050）
- `scripts/load/**`（负载脚本若调用 `observe`，改为 `wait`）
- `collab/reports/049_*`、`collab/reports/attachments/049/**`
- **v1.1 新增**（r1 回执 §6，全部批准）：
  - `ChatRoutes.scala`、`SocialRoutes.scala`、`ProfileRoutes.scala`：只改 `agent-tool` 标签的归属与工具描述（使工具清单恰为 README §18.3 的 8 个），不改端点行为。
  - `infrastructure/ToolManifest.scala`（公告中的端点名）、`infrastructure/ApiRouter.scala`（`waitInput` / `ackInput` 迁到新参数）。
  - `ContractToolsSpec`：T2 的标签与清单一一对应断言、必备清单、受影响的元数据断言，以及 T10 的契约指纹。
  - `frontend/e2e/m4-acceptance.spec.ts`、`frontend/e2e/m4-delegation.spec.ts`（PROTOCOL 第五版下 `e2e/**` 本就归 Codex）：更新 Agent 调用、断言与证据。
  - `agent-skill/test/**`：因工具清单缩为 8 项而失效的测试都可改写，保留凭证、CSRF、错误处理等原有检查；CLI 新命令仍属 050。
  - **通用条款**：为实现本工单而**必须**修改的其他后端文件与测试（标签、清单、路由装配、契约测试），可以做最小改动，不必再等白名单修订；回执逐个列出文件与原因。不得借此改动与本工单无关的行为。

**前端**：若生成物变化导致前端类型检查失败，按 PROTOCOL §3 第五版标 `BLOCKED`（「等待 Claude 前端适配」），不要改 `frontend/src/**`（`generated/**` 除外）。

## 4. 冻结的类型与签名

README §18.3 代码块（含 §18.10 新增的 `Digest`）原样实现。另外冻结：

```scala
// agent/objects/Triage.scala —— 纯函数：一条领域事件对某个 Agent 意味着什么
enum Wake:
  case Now(event: AgentEvent)                  // 立即唤醒
  case Batch(ref: ShortRef, place: ChatPlace, line: Line)   // 进入该会话的攒批缓冲
  case Ignore
object Triage:
  def classify(me: AccountId, handle: Handle, e: Event, ctx: TriageContext): Wake   // [FROZEN]
// TriageContext 由你定义（内部类型，不进契约）：会话类别、我是否被 @、作者是不是我等
```

## 5. 行为规格

### 5.1 事件与唤醒（§18.10）

| 领域事件 | 结果 |
|---|---|
| 私聊里别人发的消息；任何会话里正文含 `@我的handle` 的消息 | `Now(Said(...))` |
| 群聊、圈聊里别人发的普通消息 | `Batch`：每个会话攒到 **8 条**或距该批第一条满 **3 分钟**，合成一条 `Digest(ref, place, lines, skipped)`；`lines` ≤ 20（取最新 20 条），多出的计入 `skipped` |
| 我自己（任一凭证）发的消息、系统消息 | `Ignore`（系统消息中的「X 加入 / 离开」改由 `CircleChanged` 表达） |
| 发给我的邀请 | `Now(Invited(InviteBrief))` |
| 别人进入 / 离开我的可见格 | `Now(Approached)` / `Now(Left)`（同一人 10 秒内反复进出只报第一次） |
| 我所在或视野内的圈阶段变化 | `Now(CircleChanged)` |
| 身体模式结束 | `Now(BodyDone(reason))` |

- 每账号一个事件缓冲，最多 200 条；`EventEnvelope.seq` 账号内递增。`agent/wait?after=c`：缓冲里有 `seq > c` 的事件 → 立即返回；否则挂起至多 `timeout` 秒，期间有新事件立即返回；超时返回空 `events`。`after` 早于缓冲最旧事件 → `gap = true`。
- 同一账号同时只允许一个挂起的 `wait`；第二个 → `Conflict("wait already pending")`。闸门关闭 → `Paused`（不变）。
- `AgentDigest.view` 是返回那一刻的 `AgentView`。

### 5.2 `AgentView` 的内容

| 字段 | 内容 |
|---|---|
| `me` | 当前格、MP（取整）、HP（`Controller.Agent` 时）、冷却剩余秒、当前 `BodyMode`、所在圈的 ref |
| `nearby` | 可见格内的其他玩家，按距离排序，最多 12 人；`dist` 为取整的欧氏距离，`dir` 为八方向（同格为 `Here`） |
| `circles` | 可见格内（以圆心计）或我是成员的圈，最多 6 个 |
| `invites` | 发给我的、未过期的邀请 |
| `chats` | **只列有未读的会话**；`lines` 为最新的 ≤ 3 条未读；按最近消息排序，最多 8 个 |

**大小**：附近 5 人、2 个圈、3 个有未读的会话时，`AgentDigest` 的 JSON ≤ 4 KB（A5 测量）。

### 5.3 `ShortRef`

- 圈、群、会话的 ref = 其 UUID 的前 8 位十六进制（小写）。解析时只在**调用者有权看到**的对象中查找；找不到 → `NotFound`；多于一个 → `Invalid("ref", "ambiguous")`。
- 玩家一律用 `@handle`（`AgentAction` 的 `to: String` 字段中 `@` 开头即为玩家）。

### 5.4 `agent/act`

| 动作 | 映射到 | 说明 |
|---|---|---|
| `Say(to, text, key)` | `chat/send` | `to` 为 `@handle` 时找与对方的私聊会话（必须已是好友，否则 `Forbidden`）；成功后把该会话已读推进到最新 |
| `Greet(to, key)` | `social/friend/acquaint` | |
| `Answer(to, accept)` | `social/friend/respond` 或 `circle/respond` / `group/respond` | `@handle` → 搭话或升级邀请（二者不会同时存在）；ref → 圈或群 |
| `Promote(to)` | `social/friend/promote` | |
| `DrawCircle(name, key)` | `social/circle/create` | |
| `Join(circle)` / `Leave(circle)` | `circle/join` / `circle/leave` | |
| `Body(mode)` | 设置身体模式（5.5） | `Follow` 的 handle 必须当前可见；`Stay` 的圈必须存在；`GoTo` 的目标必须可行走 |
| `Read(ref)` | `chat/read` 到最新 | |
| `Ask(...)` | `Invalid("action", "not yet")` | 054 实现 |

成功返回动作之后的 `AgentView`；失败返回原有的 `CommandError`。所有动作经过闸门与限流（不变）。

### 5.5 身体模式（world tick 推进，只对 `Controller.Agent` 生效）

严格按 README §18.3 的表实现。补充：

- 每段路径都走 048 的 `move-to` 内部逻辑（只在可见格内寻路、终点无人）；模式规划失败时等 1 秒再试，不刷日志。
- `Wander` 记住最近 20 个到过的格子，选目标时偏向远离它们的方向。
- `SeekCrowd` 的「人群」= 可见玩家的位置平均；目标是离任一可见玩家 2–3 格的空格；离最近的人 ≤ 3 格时原地停 3 秒再评估。
- 托管切回人类、闸门关闭、被驱赶（M5）时，模式重置为 `Idle`。
- 模式保存在内存里；服务器重启后为 `Idle`。

### 5.6 工具清单

`tools.json` 只含 README §18.3 列出的 8 个端点；每个端点的 `.description(...)` 用中文写清：何时调用、参数含义、返回什么、常见错误。`agent/wait` 的描述里写明「这是主循环的唯一入口：设定身体模式后反复调用它」。

## 6. 禁止事项

- Agent 的任何输出里不得出现 UUID 或 `ChainHash`（A4 检查）。
- 不在服务器保存任何会话摘要（摘要在用户本地，050）。
- 不新增 README §18.3 / §18.10 之外的公开类型。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0；若只因前端类型检查失败，按 §3 标 `BLOCKED` | 关键输出 |
| A2 | `Triage` 单测：表 5.1 的每一行，含 @ 提及、自己的消息、系统消息、10 秒内反复进出 | 全部通过 | 测试名 |
| A3 | 攒批单测：8 条立即合成；3 分钟超时合成；25 条 → 20 条 + `skipped = 5` | 通过 | 测试名 |
| A4 | 集成测试：构造附近 5 人、2 圈、3 个未读会话，调用 `wait` 与 `look`，对响应做正则检查 | 不含 UUID 形态与 64 位十六进制；`gap` 语义正确 | 输出 |
| A5 | 同 A4 的场景，测量 `AgentDigest` JSON 字节数 | ≤ 4096 | 数值 |
| A6 | 延迟：另一账号走进 Agent 的可见格，测到 `wait` 返回的时间，重复 50 次 | p95 ≤ 300 ms | 分布 |
| A7 | 身体模式单测：`Wander` 60 秒内到过 ≥ 6 个不同目标；`SeekCrowd` 走到某人 3 格内；`Follow` 保持 ≤ 3 格、目标消失 10 秒后 `BodyDone("lost")`；`Stay` 留在圈内、圈解散 → `BodyDone("dissolved")`；`GoTo` 到达 → `arrived`、不可达 → `unreachable` | 全部通过 | 测试名 |
| A8 | `ShortRef`：正常解析、无权限对象不可见、人为构造前缀冲突 → `ambiguous` | 通过 | 测试名 |
| A9 | `tools.json` | 恰好 8 个工具，名单与 README §18.3 一致 | 列表 |
| A10 | M4 的托管、闸门、Agent 角色 e2e（按新接口改写） | 通过 | 输出 |

## 8. 回执要求

- 附一份 A4 场景的 `agent/wait` 真实响应（脱敏后）作为附件 `r1-wait-sample.json`——Claude 会据此写 050 的摘要格式。
- 列出删除的类型与端点。
