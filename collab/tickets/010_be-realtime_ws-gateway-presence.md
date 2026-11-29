# 010 · WebSocket 网关：标签页角色、接管、行走、视野 Roster、浏览器在场（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | be-realtime |
| 依赖 | 009（DONE：`WorldApi.enter` / `leave` / `step` / `selfStatus` / `info`、`StepResult`）；007（DONE：`IdentityApi.actorFor`、会话 Cookie）；002 + 016（DONE：`ClientFrame` / `ServerFrame` 与严格的帧契约、帧样例）；000（DONE：`Presence.blockers`、`AgentGate`、`TabRole`、`GameRules` 中的 `wsPingSec` / `connectionTimeoutSec` / `presenceGraceSec`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

浏览器打开世界页时连上 `GET /ws`：角色进入世界；同一账号的第一个标签页是 Pilot，之后的是 Occupied，可以接管；Pilot 上报的 `Step` 经服务器裁决；每 100 ms 收到视野内其他角色的 `Roster`；服务器用 **WebSocket 协议层 Ping** 判断页面是否还在，最后一个页面断开后保留 90 秒宽限，宽限期满角色离开世界。这是 README §2.2 浏览器在场记账的人类侧实现；Agent 侧（`agentLastSeen`、`Paused`）是 M4。

## 2. 背景与已定规则

- README §2.2（三个条件、宽限、后台标签页也算在场）、§7.8（帧定义；**没有应用层 Ping**）、§8.7、§9（时序图、Step 校验、每连接每秒最多 15 帧）、决策 D-003、D-013。
- **认证**：只接受人类会话 Cookie（`IdentityApi.actorFor` 返回 `via = Human`）。没有凭证、凭证无效或带 Bearer → 升级前返回 401（`CommandError` JSON）。`Origin` 头必须等于 `AppConfig.publicOrigin`，否则 403 `Forbidden("origin")`（防跨站 WebSocket 劫持）。
- **角色**（托管恒为 Human，`Monitor` 在 M4 才出现）：
  - 账号的第一个连接 → `Pilot`；其余 → `Occupied`。
  - `Occupied` 发 `TakeOver` → 它成为 `Pilot`，原 `Pilot` 变 `Occupied`；两者各收一条 `RoleChanged`。`Pilot` 发 `TakeOver` → 忽略。
  - `Pilot` 断开而仍有其他连接 → 最早打开的连接成为 `Pilot`，收到 `RoleChanged(Pilot)`。
- **在场**：`worldPages` = 该账号当前连接数。降为 0 时 `browserGraceUntil = now + presenceGraceSec`；宽限期内有新连接 → 清空 `browserGraceUntil`，角色从未离开世界。宽限期满仍为 0 → `world.leave(account)`。`Presence(delegation = Human, worldPages, browserGraceUntil, agentLastSeen = None)`；`AgentGate(presence, Presence.blockers(presence, now, rules))`。presence 任何变化 → 该账号所有连接收到 `GateChanged`。
- **存活**：每个连接每 `wsPingSec`（20 s）由服务器发一个协议层 Ping 帧；收到**任何**帧（含浏览器自动回的 Pong）都刷新该连接的"最近收到时间"；超过 `connectionTimeoutSec`（45 s）没有收到任何帧 → 服务器关闭该连接，按断开处理。http4s 默认会吞掉 Ping/Pong，必须关闭这一过滤（`WebSocketBuilder2.withFilterPingPongs(false)`）才能看到 Pong。
- **行走**：只处理 `Pilot` 的 `Step`：`world.step` → `Moved(self)` 发 `Status(self)`；`Corrected(pos)` 发 `Correction(pos)`。`Occupied` 的 `Step` 忽略。
- **Roster**：每 100 ms 给每个连接发一次 `Roster`，内容为**其他**在世界中的角色里，位于以本账号角色为中心、半宽 `viewHalfWidth` / 半高 `viewHalfHeight` 格矩形内（含边界，按 `Pos` 比较）的 `AvatarView`；上一次在列表中、这一次不在的账号 → 发 `Gone(account)`。本账号不在世界中时 `Roster` 为空。
- **限流**：一个连接在任意 1 秒窗口内收到超过 15 个文本帧 → 关闭（WebSocket 关闭码 1008）。
- **帧编码**：文本帧，内容为 `ServerFrame` / `ClientFrame` 的 circe JSON；解码失败的客户端帧 → 关闭（1003）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/realtime/objects/RealtimeTypes.scala`（新建：`ConnectionId`）
- `backend/src/main/scala/ahc/services/realtime/objects/TabSessions.scala`（新建：纯函数状态机）
- `backend/src/main/scala/ahc/services/realtime/objects/RosterView.scala`（新建：纯函数视野裁剪与 Gone 计算）
- `backend/src/main/scala/ahc/services/realtime/api/Gateway.scala`（新建）
- `backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala`（新建）
- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（只在 trait 与两个实现中追加 `avatars`，见 §4）
- `backend/src/main/scala/ahc/infrastructure/HttpServer.scala`（改为 `withHttpWebSocketApp`）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`（新签名见 §4）
- `backend/src/main/scala/ahc/Main.scala`（装配）
- `backend/src/test/scala/ahc/services/realtime/**`（新建：`TabSessionsSpec`、`RosterViewSpec`、`GatewaySpec`）
- `backend/src/test/scala/ahc/services/world/WorldSpec.scala`、`ahc/services/identity/IdentitySpec.scala`、`ahc/services/profile/ProfileSpec.scala`（只改 `ApiRouter` 调用处，以及 `WorldSpec` 中追加 `avatars` 用例）
- `frontend/e2e/m1-ws.spec.ts`（新建：在真实浏览器页面里用原生 `WebSocket` 验收，不写任何前端源码）
- `collab/shared/runbook.md`（追加：WebSocket 本地验收方法）
- `collab/reports/010_rK.md`、`collab/reports/attachments/010/**`

不得修改：`Frames.scala`、`Presence.scala`、`GameRules.scala`、`Movement.scala`、`Vitals.scala`、`contract/**`、`frontend/src/**`、其他 e2e 文件。不新增依赖（fs2、http4s 已在类路径上）。本工单不改 HTTP 契约。

## 4. 冻结的类型与签名

```scala
package ahc.services.realtime.objects
object RealtimeTypes: // [FROZEN]
  opaque type ConnectionId = java.util.UUID      // 一个 WebSocket 连接；只在服务器内部使用，不出现在帧里
  object ConnectionId:
    def apply(value: java.util.UUID): ConnectionId
    extension (id: ConnectionId) def value: java.util.UUID

final case class Tab(id: ConnectionId, role: TabRole)                                  // [FROZEN]
/** 一个账号的全部连接（按打开顺序）与宽限截止时间。 */
final case class AccountTabs(tabs: Vector[Tab], graceUntil: Option[Timestamp])        // [FROZEN]
object AccountTabs:
  val empty: AccountTabs = AccountTabs(Vector.empty, None)

object TabSessions: // [FROZEN] 纯函数
  /** 第一个连接为 Pilot，否则 Occupied；清空宽限。 */
  def connect(s: AccountTabs, id: ConnectionId): (AccountTabs, TabRole)
  /** 移除连接；若移除的是 Pilot 且仍有连接，最早的连接成为 Pilot；连接数降为 0 时设置宽限。返回需要通知的角色变化。 */
  def disconnect(s: AccountTabs, id: ConnectionId, now: Timestamp, rules: GameRules): (AccountTabs, List[(ConnectionId, TabRole)])
  /** id 为 Occupied 时与当前 Pilot 交换；否则不变、无通知。 */
  def takeOver(s: AccountTabs, id: ConnectionId): (AccountTabs, List[(ConnectionId, TabRole)])
  def graceExpired(s: AccountTabs, now: Timestamp): Boolean                           // 无连接且 now ≥ graceUntil
  def presence(s: AccountTabs): Presence                                              // delegation = Human, agentLastSeen = None

object RosterView: // [FROZEN] 纯函数
  def visible(viewer: Pos, others: List[AvatarView], rules: GameRules): List[AvatarView]
  /** previous 中有、current 中没有的账号。 */
  def gone(previous: Set[AccountId], current: List[AvatarView]): List[AccountId]
```

```scala
package ahc.services.world.api
trait WorldApi:
  def avatars: IO[List[AvatarView]]   // [FROZEN] 追加：所有在世界中的角色（m0Placeholder 返回空列表）
```

```scala
package ahc.services.realtime.api
/** 测试可缩短的时序；生产取 GameRules 与 README §9 的值。 */
final case class GatewayTiming(ping: FiniteDuration, timeout: FiniteDuration, grace: FiniteDuration,
                               roster: FiniteDuration, sweep: FiniteDuration)          // [FROZEN]
object GatewayTiming:
  def from(rules: GameRules): GatewayTiming  // 20 s、45 s、90 s、100 ms、1 s

trait Gateway: // [FROZEN]
  /** 一个已认证的人类连接的完整生命周期：发送流 + 接收管道（供 WsRoutes 交给 WebSocketBuilder2）。 */
  def session(account: AccountId): Resource[IO, (Stream[IO, WebSocketFrame], Pipe[IO, WebSocketFrame, Unit])]
  /** 当前的闸门（测试与日志用）。 */
  def gate(account: AccountId): IO[AgentGate]

object Gateway:
  /** 启动 Roster 与宽限扫描的后台任务，随 Resource 释放。 */
  def live(world: WorldApi, timing: GatewayTiming, clock: IO[Timestamp] = Timestamp.now): Resource[IO, Gateway] // [FROZEN]

object ApiRouter:
  def httpApp(auth: Auth, identity: IdentityApi, profile: ProfileApi, world: WorldApi, gateway: Gateway,
              cookieSecure: Boolean, publicOrigin: String): WebSocketBuilder2[IO] => HttpApp[IO]       // [FROZEN]
```

- `GET /ws` 由 `WsRoutes` 用 http4s 直接实现（不经 tapir，不进入 OpenAPI）；`Csrf` 继续包住整个应用（`GET` 不受影响）。

## 5. 行为规格

**纯函数（`TabSessionsSpec`、`RosterViewSpec`）**

| # | 场景 | 期望 |
|---|---|---|
| T1 | 空 → connect(a) → connect(b) | a = Pilot，b = Occupied；presence.worldPages = 2，无宽限 |
| T2 | takeOver(b) | b Pilot、a Occupied，通知两条 |
| T3 | takeOver(a 已是 Pilot) | 无变化、无通知 |
| T4 | disconnect(Pilot)，仍有 b、c | 最早的 b 成为 Pilot，通知一条 |
| T5 | disconnect 最后一个 | 连接为空，`graceUntil = now + 90s`；`graceExpired` 在 89 s 为 false、90 s 为 true |
| T6 | 宽限期内 connect | 宽限清空，新连接为 Pilot |
| T7 | presence → `Presence.blockers` | 有页面时不含 `NoWorldPage`，含 `AgentOffline`、`HumanControl`；宽限期满无页面时三者都有 |
| R1 | `visible`：边界上（dx = 16、dy = 10）的角色在内，dx = 16.01 的不在；自己不在列表中（调用方已排除） | 如左 |
| R2 | `gone`：上次 {x, y}，本次只有 y | `[x]` |

**IO（`GatewaySpec`：假世界或真实 `WorldApi` + 测试数据库，`GatewayTiming` 缩短到毫秒级，时钟可控）**

| # | 场景 | 期望 |
|---|---|---|
| G1 | 第一个 session | 依次收到 `Welcome(Pilot, info, gate)`、`Status(self)`；`world.enter` 被调用一次 |
| G2 | 同一账号第二个 session | 第二个收到 `Welcome(Occupied, …)`；两个都收到 `GateChanged`（worldPages = 2） |
| G3 | 第二个发 `TakeOver` | 两条 `RoleChanged`，角色交换 |
| G4 | Occupied 发 `Step` | 无 `Status`、无 `Correction` |
| G5 | Pilot 发合法 `Step` / 撞墙 `Step` | `Status` / `Correction` |
| G6 | 关闭所有 session，宽限内重连 | 角色一直在 `world.avatars` 中；重连后 gate 无 `browserGraceUntil` |
| G7 | 关闭所有 session，宽限期满 | `world.leave` 被调用；另一账号的连接收到 `Gone` |
| G8 | 两个账号相邻 | 各自的 `Roster` 只含对方 |
| G9 | 1 秒内 16 个文本帧 | 连接被关闭 |
| G10 | 连接在 `timeout` 内不发任何帧（测试中不回 Pong） | 被服务器关闭并按断开处理；持续回 Pong 的连接不会被关闭 |
| G11 | 无法解码的客户端帧 | 连接被关闭 |

**真实浏览器（`e2e/m1-ws.spec.ts`，Chromium，在页面里 `new WebSocket(location.origin.replace("http", "ws") + "/ws")`，Cookie 由浏览器自动带上）**

| # | 场景 | 期望 |
|---|---|---|
| B1 | 未登录页面打开 `/ws` | 连接失败（`onerror` / `onclose`，从未收到帧） |
| B2 | 登录后两个页面各开一个连接 | 第一个 `Welcome.role = Pilot`，第二个 `Occupied`；`TakeOver` 后角色交换 |
| B3 | 账号 A、B 都在出生点附近 | A 的 `Roster` 含 B 的 `AvatarView`（`controller.kind = Human`） |
| B4 | 关闭 A 的全部连接 | 90 s 宽限内 B 的 `Roster` 仍含 A；宽限期满后 B 收到 `Gone(A)`，之后的 `Roster` 不含 A（本用例约 100 秒，允许单独标记为慢测试） |
| B5 | A 关闭后 30 s 内重新连接 | B 从未收到 `Gone(A)` |

## 6. 禁止事项

- 不实现应用层 Ping/Pong 帧；不新增帧类型或字段（帧已冻结）。
- 不实现托管切换、Agent 闸门拦截、`Monitor` 角色（M4）。
- 不写任何前端源码（客户端在 013）。
- 不新增依赖。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.realtime.* ahc.services.world.*"` | 全部通过，覆盖 T1–T7、R1–R2、G1–G11 | 用例名列表 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` 后 `git status` | 空（HTTP 与帧契约都不变） | 输出 |
| A4 | 空库启动 `sbt run` 与 `npm run dev`；`npx playwright test e2e/m1-ws.spec.ts` | B1–B5 全部通过（经 5173 代理连接 `/ws`） | 测试输出；各用例收到的帧序列（`kind` 列表）写入 `rK-ws-frames.txt` |
| A5 | 同一环境运行其余全部 e2e | 全部通过 | 测试输出 |
| A6 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件 | 工作区干净 | `status` 输出 |
| A7 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写明协议层 Ping 的发送方式、Pong 如何被计入"最近收到时间"，以及 Vite 代理是否透传 Ping/Pong（若不透传，说明 B4/B5 的结论是否仍成立）。
