# 032 · Agent 闸门：输入归位、托管切换、请求拦截与通知（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-world + be-realtime + infrastructure |
| 依赖 | **031 DONE**（Agent 凭证可签发；`Auth.humanOnly`；契约链 031 → 032）；010 / 019 ✔（`Gateway`、`TabSessions`、`KeyedLocks`、`GateChanged` 推送）；009 ✔（`WorldApi`、`avatars` 表）；000 ✔（`Presence`、`Presence.blockers`、`AgentGate`、`Blocker`、`CommandError.Paused` → 423）；[D-021](../shared/decisions.md)（闸门归属与拦截点）；D-013 / README §2.2（后台标签页算在场；最后一页关闭且宽限期满后暂停 Agent 的全部写操作与观察） |
| 契约 | ✱ 改 `contract/openapi.json` 与生成物；M4 契约链的第二张 |
| 版本 | v1（2026-11-30）。**031 DONE 之前不得领取**（契约链串行，且共用 Auth.scala、IdentityRoutes.scala、PairingSpec.scala） |

## 1. 目标

把 Agent 闸门的三个输入接到真实来源，并让服务器真正按闸门拦截 Agent：

- `delegation`（人类 / Agent 托管）持久化到 `avatars.delegation`，由 world 拥有；人类用 `POST world/delegation` 切换。
- `agentLastSeen` 由 world 在内存中记录：**任何**一次 Agent 凭证请求都刷新它。
- `worldPages` / `browserGraceUntil` 仍由网关的 `TabSessions` 记账（不变）。
- Agent 凭证的请求在 `Auth` 中统一处理："认证 → 记 seen → 豁免判断 → 闸门检查"，闸门关闭 → 423 `Paused(blockers)`。`identity/me` 与新端点 `GET agent/gate` 豁免。
- 阻断原因变化（托管切换、Agent 上线 / 超时、页面数与宽限）时，网关向该账号的所有世界页推 `GateChanged`。

**不做**（明确留给后续工单）：Agent 角色随闸门进出世界、`Controller.Agent(hp)`、标签页变 `Monitor`（033）；move-to、遭遇（034）；EventBus / `Relay`（035）；observe、`agent/tools`（036）；限流（042）；任何前端（040）。本工单之后，托管为 Agent 时世界中的角色行为**与现在完全相同**（仍由页面的 Pilot 控制、仍显示为 `Controller.Human`），只是 Agent 的 HTTP 请求开始受闸门约束。

## 2. 背景与已定规则

- README §2.2（三个独立条件、90 秒宽限、后台标签页算在场、闸门关闭时拒绝的范围）、§7.4（`Presence`、`AgentGate`）、§7.8（`Welcome.gate`、`GateChanged`）、§8.1 / §8.3 / §8.8（`world/delegation`、`agent/gate`、闸门豁免："除 `identity/me`、`agent/gate` 和无需登录的端点外，Agent 凭证调用任何端点——包括读聊天历史、读名片这类观察——之前都先经过闸门"）、§17-Q9（已决定）。
- **`Presence.blockers` 不变**（纯函数，[FROZEN]）。注意它的既有语义：从未打开过世界页（`worldPages = 0`、`browserGraceUntil = None`）→ `NoWorldPage`；从未有过 Agent 请求（`agentLastSeen = None`）→ `AgentOffline`；`delegation = Human` → `HumanControl`。三者可以同时成立。
- **`delegation` 的存储**：`avatars.delegation`（V1 已有列，`'human' | 'agent'`，不加迁移）。`avatars` 行在第一次进入世界时由 `WorldTables.loadOrCreate` 创建；`setDelegation` 对还没有行的账号先 `loadOrCreate`（出生点、默认 MP），再更新 `delegation`——同一事务。world 在内存中缓存每个账号的 `delegation`（第一次读取时从库加载；没有行 → `Human`），之后读取不访问数据库。
- **`agentLastSeen`**：只在内存（`Ref`）中，服务重启后为空（即重启后 Agent 下一次请求之前闸门含 `AgentOffline`）。不持久化。
- **记 seen 的时机**：Agent 凭证**认证成功之后、任何其他判断之前**。凭证无效 / 已吊销（401）不记 seen。被拒绝的请求（403 `humanOnly`、423 `Paused`、400、404……）都已记 seen——请求本身就证明 Agent 在线，所以一次请求永远不会因为 `AgentOffline` 被拒。
- **拦截顺序**（Agent 凭证）：
  1. `identity.actorFor` 认证（失败 → 401，不记 seen）；
  2. 记 `agentSeen(account)`；
  3. 若端点是 H 专用（`Auth.humanOnly`）→ 403 `Forbidden("humanOnly")`（**先于**闸门：H 端点对 Agent 永远不可用，与闸门状态无关）；
  4. 若端点在豁免清单（`identity/me`、`agent/gate`）→ 放行；
  5. 计算闸门；`blockers` 非空 → 423 `Paused(blockers)`；否则放行。
- **人类会话**的请求不经过闸门、不记 seen（步骤 2–5 只对 `ActorKind.Agent`）。
- **无需登录的端点**（`world/info`、`identity/register`、`identity/login`、`identity/agent/pair`）不经 `Auth`，不受影响。
- **WebSocket**：`/ws` 仍只接受人类 Cookie（`WsRoutes` 不变）。
- **通知**：网关对每个有世界页的账号记住"最近一次推送的 `blockers`"。以下时刻重新计算，若与上次推送不同则向该账号全部世界页推 `GateChanged(gate)`：连接 / 断开（现有行为保留，照推）、`setDelegation`、`agentSeen`（Agent 从离线变为在线时）、网关每秒的 sweep（Agent 超时、宽限期满）。没有世界页的账号不推（没人可推），只在下次连接的 `Welcome.gate` 中体现。
- **Agent 超时**由网关现有的 1 秒 sweep 发现：遍历有世界页的账号，计算闸门，`AgentOffline` 出现即推一次。
- **吊销**（031）之后旧凭证 → 401（认证失败），**不是** 423；也不记 seen，因此约 60 秒后闸门出现 `AgentOffline`。
- **热路径不访问数据库**：`agentSeen` 与闸门计算只读内存（`delegation` 缓存、`agentLastSeen`、网关 `State`）；只有 `setDelegation` 写库。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（`trait` 追加 §4.1 的四个方法；`live` 内实现；`m0Placeholder` 补全）
- `backend/src/main/scala/ahc/services/world/tables/WorldTables.scala`（追加读 / 写 `delegation` 的查询）
- `backend/src/main/scala/ahc/services/world/objects/Requests.scala` 或现有的请求类型文件（追加 `DelegationRequest`；若 `TeleportRequest` 所在文件不同，放在同一文件，回执说明）
- `backend/src/main/scala/ahc/services/world/routes/WorldRoutes.scala`（追加 `world/delegation`；`serverEndpoints` 追加 `gateway` 参数）
- `backend/src/main/scala/ahc/services/realtime/api/Gateway.scala`（`trait` 追加两个方法；闸门组合与通知；sweep 追加超时检查）
- `backend/src/main/scala/ahc/services/realtime/objects/TabSessions.scala`（只改 `presence` 的签名与实现）
- `backend/src/main/scala/ahc/services/agent/routes/AgentRoutes.scala`（新建，只含 `agent/gate`）
- `backend/src/main/scala/ahc/infrastructure/Auth.scala`（`trait` 追加 `identify`；`live` 签名追加 `gateway`；`humanOnly` 改为基于 `identify`）
- `backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala`（只把 `me` 的安全逻辑改为 `auth.identify`）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`、`backend/src/main/scala/ahc/Main.scala`（装配）
- 测试：`backend/src/test/scala/ahc/services/realtime/GateSpec.scala`（新建）；`TabSessionsSpec.scala`、`GatewaySpec.scala`、`WorldSpec.scala`、`PairingSpec.scala`、`IdentitySpec.scala`、`ProfileSpec.scala`、`ChatSpec.scala`、`SocialSpec.scala`、`CircleSpec.scala` 只改装配处（`Auth.live`、`WorldRoutes`、`TabSessions.presence` 的调用）与必要的替身补全；**不改已有用例的断言**
- `contract/openapi.json`、`frontend/src/generated/**`
- `collab/reports/032_rK.md`、`collab/reports/attachments/032/**`

不得修改：`Presence.scala`、`Blocker.scala`、`CommandError.scala`、`Frames.scala`（`GateChanged`、`Welcome` 已有）、`WsRoutes.scala`、`V1__init.sql` / `V2`（不加迁移）、`IdentityApi.scala`、前端源码、`TabSessions` 中 `presence` 以外的函数。

## 4. 冻结的类型与签名

### 4.1 world

```scala
package ahc.services.world.objects
final case class DelegationRequest(delegation: ActorKind) derives Codec.AsObject, Schema // [FROZEN]

package ahc.services.world.api
trait WorldApi: // [FROZEN] 追加
  /** 当前托管设置；内存缓存，首次读取从 avatars 加载，没有行 → Human。 */
  def delegation(account: AccountId): IO[ActorKind]
  /** 持久化（没有 avatars 行则先 loadOrCreate）并更新缓存。 */
  def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit]
  /** 记录"现在"为该账号的 agentLastSeen（world 的时钟）。只写内存。 */
  def agentSeen(account: AccountId): IO[Unit]
  def agentLastSeen(account: AccountId): IO[Option[Timestamp]]
```

### 4.2 realtime

```scala
package ahc.services.realtime.objects
object TabSessions: // [FROZEN] 只改 presence
  def presence(s: AccountTabs, delegation: ActorKind, agentLastSeen: Option[Timestamp]): Presence

package ahc.services.realtime.api
trait Gateway: // [FROZEN] 追加
  def session(account: AccountId): Resource[IO, (Stream[IO, WebSocketFrame], Pipe[IO, WebSocketFrame, Unit])]
  /** 组合页面 / 宽限（网关）与 delegation / agentLastSeen（world）。 */
  def gate(account: AccountId): IO[AgentGate]
  /** 记录 Agent 请求后返回最新闸门；阻断原因与上次推送不同则推 GateChanged。 */
  def agentSeen(account: AccountId): IO[AgentGate]
  /** 持久化托管设置后返回最新闸门，并向该账号全部世界页推 GateChanged。 */
  def setDelegation(account: AccountId, delegation: ActorKind): IO[AgentGate]
// Gateway.live 的签名不变
```

锁顺序沿用 019：网关账号锁 → world 账号锁；world 从不回调网关。`setDelegation` 在网关账号锁内执行（与连接 / 断开的通知顺序一致）。`agentSeen` 可以先无锁计算，只在阻断原因变化需要推送时取锁（回执说明实现）。

### 4.3 infrastructure

```scala
package ahc.infrastructure
trait Auth: // [FROZEN] 追加 identify
  /** 认证；Agent 凭证：记 seen → 闸门（关闭 → Paused）。人类不经闸门。所有普通端点用它。 */
  def authenticate(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]
  /** 认证；Agent 凭证只记 seen、不过闸门。只用于 identity/me、agent/gate 与 humanOnly。 */
  def identify(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]

object Auth:
  def live(identity: IdentityApi, gateway: Gateway): Auth // [FROZEN] 签名变更
  /** 031 的守卫改为：identify → Agent → Forbidden("humanOnly")。 */
  def humanOnly(auth: Auth)(credentials: Credentials): IO[Either[CommandError, Actor]]
  val m0: Auth // 补全 identify
```

### 4.4 端点

| 端点 | 安全 | 输入 | 输出 | 调用者 | 标签 |
|---|---|---|---|---|---|
| `POST world/delegation` | `Auth.humanOnly` | `DelegationRequest` | `AgentGate` | H | `world`（**不带** `agent-tool`） |
| `GET agent/gate` | `auth.identify`（豁免闸门） | – | `AgentGate` | A（人类调用同样返回本账号闸门） | `agent`、`agent-tool` |

- `agent/gate` 的 description 写给 Agent："不经过闸门；`blockers` 为空表示可以活动。闸门关闭时请每 30 秒查询一次，直到 `blockers` 为空。三个原因：`NoWorldPage`（人类没有打开世界页面且宽限期已过）、`AgentOffline`（你超过 60 秒没有请求）、`HumanControl`（人类接管）。"
- 所有经 `auth.authenticate` 的受保护端点的错误输出已包含 `Paused` → 423（`CommandError.output`）；契约不需要逐端点改动。

## 5. 行为规格（`GateSpec`：真实数据库 + 真实 `ApiRouter.httpApp` + `Gateway.live(world, timing, clock)`，可控时钟；Agent 凭证用 031 的配对端点取得；世界页用网关 `session` 直接驱动，并按协议回 Pong 防止连接超时）

| # | 场景 | 期望 |
|---|---|---|
| G1 | 已配对、从未打开世界页、托管 = Human：Agent 调 `profile/directory` | 423 `Paused([NoWorldPage, HumanControl])`；`agentLastSeen` 已记为请求时刻（再调 `agent/gate` 可见） |
| G2 | 同 G1，Agent 调 `identity/me`、`agent/gate` | 200；`identity/me` → `via = Agent`；`agent/gate` 的 `presence.agentLastSeen` = 本次请求时刻，`blockers` 不含 `AgentOffline` |
| G3 | 人类打开一个世界页（Pilot），把托管切为 Agent | `world/delegation` → 200 `AgentGate`；该页收到 `GateChanged`（`blockers` 为 `[AgentOffline]` 或 `[]`，取决于 Agent 是否在 60 秒内请求过）；随后 Agent 调 `profile/directory` → 200；若之前是 `[AgentOffline]`，该请求使网关再推一次 `GateChanged(blockers = [])` |
| G4 | **在场场景 P1（后台标签页）**：G3 的状态下页面保持连接（回 Pong），时钟推进 6 分钟，Agent 每 30 秒请求一次 | 全部 200；期间没有 `GateChanged`（阻断原因未变） |
| G5 | **P2（关闭最后一页）**：G3 的状态下关闭页面；时钟 +89 秒时 Agent 请求；+90 秒时再请求 | +89 秒 200；+90 秒 423 `Paused([NoWorldPage])`；（没有页面，不推） |
| G6 | **P3（宽限期内重开）**：关闭后 +30 秒重新连接；之后 Agent 在 +60、+120 秒请求 | 全部 200；新页的 `Welcome.gate.blockers = []`；`browserGraceUntil` 被清空 |
| G7 | **Agent 超时**：G3 的状态下 Agent 停止请求 | 最后一次请求后满 60 秒的下一次 sweep，页面收到**恰好一次** `GateChanged([AgentOffline])`；之后 Agent 一次请求 → 200，页面收到 `GateChanged([])` |
| G8 | **人类接管**：G3 的状态下人类切回 Human | 页面收到 `GateChanged([HumanControl])`；Agent 请求 → 423 `Paused([HumanControl])`；`agent/gate` 仍 200；再切回 Agent → `GateChanged([])`，Agent 请求 200 |
| G9 | **持久化**：切为 Agent 后，用同一数据库新建 `WorldApi.live` 与 `Gateway`（模拟重启） | `world.delegation` = Agent；`agentLastSeen = None`（闸门含 `AgentOffline`，直到 Agent 下一次请求） |
| G10 | 从未进入世界的账号切换托管 | `avatars` 行被创建（出生点、默认 MP），`delegation = 'agent'`；之后第一次进入世界位置为出生点 |
| G11 | **吊销**：G3 的状态下人类吊销 Agent，旧凭证请求 | 401 `Unauthenticated`（不是 423）；不记 seen：60 秒后页面收到 `GateChanged([AgentOffline])` |
| G12 | **H 专用优先于闸门**：闸门关闭（G1 的状态）时 Agent 调 `pairing-code`、`agent/revoke`、`GET identity/agent`、`world/delegation` | 都是 403 `Forbidden("humanOnly")`（不是 423），无副作用；seen 已记 |
| G13 | **人类不经闸门**：托管 = Agent、没有世界页、Agent 离线；人类 Cookie 调 `profile/directory`、`social/relations`、`chat/inbox` | 全部 200 |
| G14 | 无需登录端点 | Agent 不带凭证调 `world/info` → 200；带 Agent 凭证调 `world/info` → 200 且**不**记 seen（不经 `Auth`） |
| G15 | `world/delegation` 校验 | 不带 CSRF → 403 `Forbidden("csrf")`；体不合法 → 400；未登录 → 401 |
| G16 | **并发**：托管 = Agent、页面在线；20 个并发 Agent 请求与一次 Human ↔ Agent 切换交错 | 无死锁（整体在 5 秒内完成）；每个响应要么 200 要么 423 `Paused([HumanControl])`，与其发生时的托管一致；页面收到的最后一个 `GateChanged` 与最终托管一致 |
| G17 | `TabSessions.presence`（`TabSessionsSpec`） | 用给定的 `delegation` 与 `agentLastSeen` 原样填入 `Presence`；`worldPages`、`browserGraceUntil` 与原实现相同 |
| G18 | 回归 | 024–030 的全部后端用例照常通过（人类路径不变；测试中的 Agent 请求按新规则处理时，若既有用例依赖"Agent 不受闸门约束"，在回执中逐条列出并说明如何在该用例中打开闸门——**不得**改断言） |

## 6. 禁止事项

- 不改 `Presence.blockers`、`Blocker`、`CommandError`、帧契约；不加迁移。
- 不实现 Agent 角色进出世界、`Controller.Agent`、`Monitor` 角色、路径、遭遇、observe、EventBus、限流、前端（见 §1 "不做"）。
- 不在路由中各自判断闸门：闸门只在 `Auth` 中执行一次。
- 不在 Agent 请求的热路径上访问数据库。
- 不把 `world/delegation` 标为 `agent-tool`。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.realtime.* ahc.services.world.* ahc.services.identity.*"` | 全部通过，覆盖 G1–G17；`GatewaySpec`、`TabSessionsSpec`、`PairingSpec`、`IdentitySpec` 既有用例照常通过 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"`；`sbt "testOnly ahc.ContractSchemaSpec"` | 新增 2 条操作（`POST world/delegation` 无 `agent-tool`；`GET agent/gate` 带 `agent-tool`）；WS 契约与 031 逐字节相同；Spec 通过 | 路径与标签列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次；`npm run typecheck`；`npm test` | 0；两次生成逐字节相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端。人类 H 注册（Cookie），配对取得 Agent 凭证 T。按顺序：① T 调 `agent/gate`（200，`[NoWorldPage, HumanControl]`）；② T 调 `profile/directory`（423）；③ 用一个轻量同源页面（025 r1 的做法）为 H 打开 `/ws`，记录收到的全部帧；④ H `POST world/delegation {Agent}`（200）；⑤ T 调 `profile/directory`（200）；⑥ 停止 T 的请求 ≥ 65 秒，记录页面收到 `GateChanged([AgentOffline])` 的时刻；⑦ T 调 `agent/gate`（200），页面收到 `GateChanged([])`；⑧ H 切回 Human，T 调 `chat/inbox`（423 `HumanControl`）；⑨ T 调 `pairing-code`（403 `humanOnly`）；⑩ H 切回 Agent，关闭页面，在 +60 秒与 +95 秒各请求一次（200、423 `NoWorldPage`）；⑪ H 吊销，T 调 `identity/me`（401） | 每步状态码、响应体与 WS 帧符合 §2、§5；附件中 Cookie 与凭证打码 | `rK-curl.txt`、`rK-ws-frames.txt`（带时间戳） |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- `Auth.authenticate` / `identify` / `humanOnly` 的实现位置与顺序；`agentSeen` 是否在热路径上取锁及理由。
- 网关"最近推送的阻断原因"的保存方式；sweep 中超时检查的实现。
- 既有用例中受新闸门影响、需要在装配中打开闸门的清单（G18）。
- `delegation` 缓存的加载时机与 `setDelegation` 的事务内容。

## 9. 已裁定事项（起草时的开放问题）

1. **人类可以调用 `agent/gate`**：同意（前端 040 的 `GateBanner` 也可复用）；人类调用不记 seen。
2. **403 `humanOnly` 先于 423 `Paused`**：同意，H 端点对 Agent 永远不可用，与闸门状态无关。
3. **`setDelegation` 对没有 `avatars` 行的账号先 `loadOrCreate`**：同意，同一事务。
4. **`agentLastSeen` 不持久化**：同意；重启后在 Agent 下一次请求之前闸门含 `AgentOffline`。
5. **已有 Spec 只改装配与替身、不改断言**：同意；若某个已有用例必须改断言才能通过，标 `BLOCKED` 并说明，不要自行修改。