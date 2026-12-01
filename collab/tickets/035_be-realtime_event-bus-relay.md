# 035 · EventBus、`Relay` 推送与扣费后的 `Status`（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-realtime + be-social + be-chat |
| 依赖 | **033 DONE** ✔（`Gateway.reconcile` 的进出世界与角色切换、Monitor 标签页、`Outbox.sendBatch`）；**034 DONE**（共用 `Main.scala`；复用 034 的 `world/objects/ViewRect`）；025 / 026 ✔（`SocialApi` 的邀请 / 好友 / 圈流程、`ConversationAccess`、`ChatApi.send` / `postSystem`、`world.spend` 的三个调用点）；032 ✔（网关的阻断原因计算与 sweep）；[D-021](../shared/decisions.md)（026b 的后端部分并入 M4 为 035） |
| 契约 | **不改契约**：`ServerFrame.Relay(event: Event)`、`Event.{World, Social, Chat}`、`WorldEvent`、`SocialEvent`、`ChatEvent.Posted` 都已在帧契约中且 [FROZEN]；`openapi.json`、`ws-frames.schema.json`、`agent-skill/tools.json` 逐字节不变。不在 M4 契约链上 |
| 版本 | v1（2026-11-30）。**034 DONE 之前不得领取**（共用 `Main.scala`；使用 `ViewRect`） |

## 1. 目标

让服务器在社交、聊天与角色状态发生变化时**主动**通知相关账号，而不是让浏览器每 3–5 秒轮询（029_r1 §3 的负载差异）：

- 新建进程内的 `EventBus`：模块在事务提交之后发布 `(受众, Event)`；发布**永不阻塞、永不让命令失败**；每个订阅者有界缓冲，慢订阅者丢最旧的并计数。
- 网关订阅总线，把与某账号相关的事件以 `ServerFrame.Relay(event)` 发给该账号的**所有**世界页（Pilot、Occupied、Monitor）。
- HTTP 扣费（画圈、搭话、发消息）成功后，网关向该账号的世界页推一次当前的 `Status`（MP 不再停在扣费前的值）。
- 为 036 的 observe 长轮询提供按账号的订阅接口。

**不做**：前端消费 `Relay`、取消轮询（041）；observe（036）；任何新帧或新事件类型；群（M5 的 `GroupChanged` 不发布）；驱赶（M5 的 `Repelled` 不发布）。

## 2. 背景与已定规则

- README §5（依赖方向：chat 定义接口、social 实现、在 `Main` 装配——本工单的发布接口沿用同一"依赖倒置"做法）、§7.8（`Event`、`Relay`："与自己相关的领域事件"）、026 起草稿附录（026b 草案）。
- **前端现状**：`liveReducer` 对 `Relay` 原样忽略（`liveReducer.test.ts` 已有用例），所以本工单上线后浏览器只是多收到一些被忽略的帧，行为不变；041 再消费。
- **发布接口归属（依赖倒置）**：social、chat 不直接依赖 realtime 的 `EventBus`，各自定义一个只含发布方法的小接口（§4.2），由 `Main` 用 `EventBus` 的适配器实现；`live` 构造器追加**带默认值 `noop`** 的参数，既有调用处（各 Spec、`Main.chatAndSocial` 的旧调用）无需改动即可编译。
- **WorldApi 不改**：扣费后的 `Status` 由 social 在 `world.spend` 成功后发出"该账号状态已变"的信号；`ControlChanged` 与 `GateChanged` 由网关自己发布（网关本来就知道进出世界与阻断原因的变化）。034 的 10 Hz 行走扣费**不**推 `Status`（Monitor 标签页通过 `Roster` 看到位置；MP 在下一次 `Status` 时更新）。
- **发布时机**：一律在数据库事务**提交之后**、在该命令的系统消息写入**之后**（与 026 "先提交社交事务，再写系统消息" 的顺序一致）。事务回滚、幂等重放、校验失败都**不**发布。发布出错（包括总线已关闭）只记日志，绝不改变命令的返回值。
- **顺序保证**：同一个发布者 fiber 依次发布的事件，在每个订阅者处保持相同顺序；不同发布者、不同账号之间**没有**全局顺序。网关按总线顺序依次投递，因此每个标签页看到的 `Relay` 顺序与总线顺序一致。`Relay` 与网关直接发出的 `Status` / `GateChanged` / `RoleChanged` 帧之间**没有**顺序保证。
- **受众规则**（发布者计算，写在事件旁边）：

| 事件 | 发布者与时机 | 受众 |
|---|---|---|
| `Social(InvitationSent(inv))` | social：`acquaint` / `promote` 写入邀请后；`createCircle` 为每个被邀请者各一条 | `{inv.from, inv.to}` |
| `Social(InvitationClosed(inv, accepted))` | social：`respond` / `respondCircle` 接受或拒绝后；`block` 删除的每条未处理邀请（`accepted = false`） | `{inv.from, inv.to}` |
| `Social(FriendshipChanged(a, b))` | social：成为临时好友、升级为永久、`remove`、`block` 删除了好友关系后 | `{a, b}` |
| `Social(CircleChanged(circle))` | social：`createCircle`、接受加入、`joinCircle`、`leaveCircle`、`renameCircle`、`setOpenness`、`sweepCircles` 的每次阶段变化之后（携带提交后的最新 `Circle`） | 当前成员 ∪ 此刻在世界中、且圆心格中心落在其视野矩形内的玩家（`ViewRect`，与 `circle/nearby` 同一口径）∪（仅在消散 / 离开时）刚离开的成员 |
| `Chat(Posted(message, audience))` | chat：`send` **新插入**的玩家消息之后（同键重放不发布），以及每条 `postSystem` 之后 | `audience = ConversationAccess.audience(conversation)`：私聊 = 好友行的双方（行存在即可读，与 025 的读权限一致）；圈聊 = 当前成员（含已消散圈的成员）。事件的 `audience` 字段与总线受众相同 |
| `World(ControlChanged(account, controller))` | 网关：`reconcile` 让角色进入（`Some(controller)`）、离开（`None`）世界，或在世界中切换控制者之后 | `{account}` |
| `World(GateChanged(account, gate))` | 网关：每次计算出的阻断原因与该账号上次发布的不同时（**包括没有世界页的账号**，例如宽限期到期、Agent 超时） | `{account}`；**只给总线订阅者（036）**，网关的 `Relay` 投递**跳过**此事件（世界页已经通过 `ServerFrame.GateChanged` 收到） |
| 扣费信号 `SelfChanged(account)`（内部，不是 `Event`） | social：`acquaint`、`createCircle` 中 `world.spend` 成功之后；`ConversationAccess.charge` 成功之后（即使随后插入回滚，多推一次当前状态也无害） | 网关读取 `world.selfStatus(account)`，若在世界中，向该账号全部世界页发 `ServerFrame.Status`（读的是**投递时**的当前状态，不会用旧值覆盖新值） |

- **容量与背压**：
  - 网关的总订阅：缓冲 **4096** 条；单账号订阅（036）：缺省 **256** 条。缓冲满时丢弃**最旧**的一条再放入新的，并给该订阅的丢弃计数 +1；`EventBus.dropped` 返回全部订阅的累计丢弃数；丢弃发生时每个订阅每 10 秒最多记一条警告日志。
  - `publish` 只做内存入队，不等待任何订阅者；在没有订阅者时立即返回。
  - 网关投递到标签页沿用现有 `Outbox`（每页 128 帧，溢出按既有规则以 1013 关闭连接）——`Relay` 不另开通道。
- **订阅的生命周期**：订阅是 `Resource`；释放后该订阅的缓冲立即移除，不再计入发布开销（E4）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/realtime/api/EventBus.scala`（新建：§4.1）
- `backend/src/main/scala/ahc/services/social/api/SocialEvents.scala`（新建：§4.2）
- `backend/src/main/scala/ahc/services/chat/api/ChatEvents.scala`（新建：§4.2）
- `backend/src/main/scala/ahc/services/realtime/api/Gateway.scala`（`live` 追加 `bus` 参数；`tasks` 中订阅并投递；在 `reconcile` 与阻断原因变化处发布 `ControlChanged` / `GateChanged`）
- `backend/src/main/scala/ahc/services/social/api/SocialApi.scala`（`live` 追加 `events` 参数；§2 表中的发布点与扣费信号；`ConversationAccess.audience` 的实现）
- `backend/src/main/scala/ahc/services/social/tables/SocialTables.scala`（只追加受众查询：按会话取好友双方 / 圈成员）
- `backend/src/main/scala/ahc/services/chat/api/ConversationAccess.scala`（追加 `audience`；`denyAll` 补全为 `Nil`）
- `backend/src/main/scala/ahc/services/chat/api/ChatApi.scala`（`live` 追加 `events` 参数；`send` 新插入后与 `postSystem` 后发布 `Posted`）
- `backend/src/main/scala/ahc/Main.scala`（创建总线、装配适配器；`chatAndSocial` 追加带默认值的 `bus` 参数；转发实例补 `audience`）
- 测试：`backend/src/test/scala/ahc/services/realtime/EventBusSpec.scala`（新建）、`backend/src/test/scala/ahc/services/realtime/RelaySpec.scala`（新建）；`ChatSpec.scala` 等含 `ConversationAccess` 替身的 Spec **只补 `audience` 的替身实现**；其余 Spec 不改（默认参数为 `noop`）。**不改已有用例的断言**
- `collab/reports/035_rK.md`、`collab/reports/attachments/035/**`

不得修改：`Frames.scala`、`WorldEvent.scala`、`SocialEvent.scala`、`Message.scala`（`ChatEvent`）、`WorldApi.scala` 与 `world/**`、`Auth.scala`、任何 `*Routes.scala`、`ApiRouter.scala`、迁移、`contract/**`、`agent-skill/**`、`frontend/**`。

## 4. 冻结的类型与签名

### 4.1 realtime

```scala
package ahc.services.realtime.api

/** 总线上流动的内部条目；不进任何契约。 */
enum BusItem: // [FROZEN]
  case Domain(audience: Set[AccountId], event: Event)
  case SelfChanged(account: AccountId)

trait EventBus: // [FROZEN]
  /** 只做内存入队、永不阻塞；出错只记日志（调用方不必处理失败）。 */
  def publish(audience: Set[AccountId], event: Event): IO[Unit]
  def selfChanged(account: AccountId): IO[Unit]
  /** 全部条目，按总线顺序；供网关使用。 */
  def subscribeAll(capacity: Int = 4096): Resource[IO, Stream[IO, BusItem]]
  /** 受众包含 account 的 Domain 事件，按总线顺序；供 036 的 observe 使用。 */
  def subscribe(account: AccountId, capacity: Int = 256): Resource[IO, Stream[IO, Event]]
  /** 全部订阅自创建以来的累计丢弃数。 */
  def dropped: IO[Long]

object EventBus: // [FROZEN]
  def live: Resource[IO, EventBus]
  val noop: EventBus                                   // 发布什么也不做；订阅得到空流
  def social(bus: EventBus): SocialEvents              // 适配器：Social(e) / selfChanged
  def chat(bus: EventBus): ChatEvents                  // 适配器：Chat(Posted(m, a))，受众 = a.toSet

object Gateway: // [FROZEN] 追加一个带默认值的参数
  def live(world: WorldApi, timing: GatewayTiming, clock: IO[Timestamp] = Timestamp.now,
           bus: EventBus = EventBus.noop): Resource[IO, Gateway]
```

实现方式由 Codex 选择，但必须满足 §2 的"不阻塞、丢最旧、计数"——fs2 `Topic` 的缺省语义是对发布者背压，**不能**直接使用；可用"按订阅登记的有界队列 + 满时先取走一条再放入"或等价做法，回执说明。

### 4.2 social、chat

```scala
package ahc.services.social.api
trait SocialEvents: // [FROZEN]
  def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit]
  def selfChanged(account: AccountId): IO[Unit]
object SocialEvents:
  val noop: SocialEvents

object SocialApi: // [FROZEN] 追加一个带默认值的参数
  def live(xa: Transactor[IO], chat: ChatApi, world: WorldApi, clock: IO[Timestamp] = Timestamp.now,
           events: SocialEvents = SocialEvents.noop): IO[SocialApi]

package ahc.services.chat.api
trait ChatEvents: // [FROZEN]
  def posted(message: Message, audience: List[AccountId]): IO[Unit]
object ChatEvents:
  val noop: ChatEvents

trait ConversationAccess: // [FROZEN] 追加
  /** 能读该会话的账号（升序、去重）；未知会话 → Nil。 */
  def audience(conversation: ConversationId): IO[List[AccountId]]

object ChatApi: // [FROZEN] 追加一个带默认值的参数
  def live(xa: Transactor[IO], access: ConversationAccess, clock: IO[Timestamp] = Timestamp.now,
           events: ChatEvents = ChatEvents.noop): ChatApi

object Main:
  private[ahc] def chatAndSocial(xa: Transactor[IO], world: WorldApi, bus: EventBus = EventBus.noop): IO[(ChatApi, SocialApi)]
```

`Main.run` 的装配顺序：`EventBus.live` → `WorldApi.live` → `Gateway.live(world, timing, bus = bus)` → `chatAndSocial(xa, world, bus)` → 其余不变。

## 5. 行为规格

`EventBusSpec` 只测总线（纯内存）；`RelaySpec` 用真实数据库、真实 `WorldApi` / `Gateway` / `SocialApi` / `ChatApi` 与 `EventBus.live`，世界页用网关的 `session` 资源（与 `GateSpec` / `AgentAvatarSpec` 相同的装配），时钟可控。"收到"一律以等待特定帧（带 5 秒挂死保护）判定，"没收到"以一个后发的标记事件之前没有出现判定，不依赖 sleep。

| # | 场景 | 期望 |
|---|---|---|
| E1 | 总线：两个 `subscribe(A)`、一个 `subscribe(B)`、一个 `subscribeAll`；发布受众 `{A}` 的事件 | 两个 A 订阅与 `subscribeAll` 各收到 1 条；B 没有 |
| E2 | 慢订阅者：`subscribe(A, capacity = 256)` 不读取，连续发布 300 条 | 每次 `publish` 在 50 ms 内返回（合计 < 1 s）；之后读取得到第 45–300 条（最新的 256 条）且顺序不变；`dropped` = 44 |
| E3 | 顺序：一个发布者依次发布 1 000 条 | `subscribeAll` 与 `subscribe(A)` 都按原顺序收到全部 |
| E4 | 生命周期：订阅资源释放后再发布 10 000 条 | 不报错、`dropped` 不再增长（已释放的订阅不再有缓冲） |
| E5 | `noop`：发布与 `selfChanged` 立即返回；订阅得到空流 | 通过 |
| E6 | 搭话：A 一个世界页；B 两个世界页（Pilot + Occupied）；C 一个世界页在远处。A 对 B 搭话 | A 的页与 B 的**两个**页都收到 `Relay(Social(InvitationSent(inv)))`；C 没有 |
| E7 | B 接受 | A、B 的页都收到系统消息的 `Relay(Chat(Posted(_, [A, B])))`、`InvitationClosed(inv, true)`、`FriendshipChanged`；C 没有 |
| E8 | 私聊：A 发一条；再用同一幂等键重发 | A、B 各收到一次 `Posted`（`author` 为 A、`via = Human`）；重发**不**产生第二条；C 没有 |
| E9 | Monitor：B 托管给 Agent（两个页都是 Monitor，闸门开），A 给 B 发私聊；Agent 凭证代表 B 回复 | B 的两个 Monitor 页都收到两条 `Posted`；Agent 回复的 `via = Agent` |
| E10 | 画圈：A 画圈，B 在圈内（被邀请），D 在 A 的视野内但不在圈内（不被邀请），E 在视野外 | A、B、D 收到 `CircleChanged(Proposed)`；B 收到 `InvitationSent(ToCircle)`；E 什么也没有 |
| E11 | sweep：B 接受后圈进入 Forming，再推进到 Settled（时钟控制） | 每次阶段变化，成员与视野内的 D 各收到一条 `CircleChanged`，携带的阶段与数据库一致；圈聊的系统消息以 `Posted` 只发给成员（D 没有） |
| E12 | 扣费后的 `Status`：A 搭话（8 MP）、画圈（15 MP）、发消息（1 MP） | 每次命令返回后 1 秒内，A 的所有世界页各收到一条 `Status`，其 `mp` 等于投递时 `world.selfStatus(A)` 的值（与扣费前相比少了对应费用，误差在回蓝 4 MP/秒之内） |
| E13 | 扣费失败：A 的 MP 不足时画圈（`NotEnoughMp`）；不在世界中时搭话 | 没有 `Status`、没有 `CircleChanged` |
| E14 | `ControlChanged`：A 切为 Agent 且闸门打开 → 角色以 Agent 进入；Agent 超时 → 离开 | A 的页依次收到 `Relay(World(ControlChanged(A, Some(Agent(_)))))` 与 `…(A, None)` |
| E15 | `GateChanged` 只走总线：A 的页在闸门变化时收到 `ServerFrame.GateChanged`，**没有**内容相同的 `Relay(World(GateChanged …))`；同时 `subscribe(A)` 收到 `World(GateChanged(A, gate))`。关闭 A 的最后一页、宽限期到期（无世界页） | `subscribe(A)` 仍收到 `GateChanged`，`blockers` 含 `NoWorldPage` |
| E16 | 发布失败不影响命令：用一个 `publish` 总是抛错的 `SocialEvents` / `ChatEvents` 替身装配 | 搭话、接受、发消息、画圈全部照常成功，数据库状态与无总线时相同；错误只出现在日志 |
| E17 | 事务回滚不发布：两个并发 `respond` 争同一邀请（025 的 S12 场景） | 只有成功的一方产生 `InvitationClosed` / `FriendshipChanged`，各恰好一条 |
| E18 | 投递吞吐：一个圈 10 名成员、每人各发 20 条（并发） | 每个成员的页都按 `seq` 递增收到全部 200 条 `Posted`；没有页因 `Outbox` 溢出被关闭；`dropped` = 0 |
| E19 | 既有回归 | `GatewaySpec`、`GateSpec`、`AgentAvatarSpec`、`SocialSpec`、`CircleSpec`、`ChatSpec`、`WorldSpec` 照常通过（默认 `noop`，断言未改） |

## 6. 禁止事项

- 不改任何帧、事件类型或契约；不发布 `Repelled`、`GroupChanged`。
- 不在数据库事务内或 `Ref.modify` 的函数内发布；不让发布的失败改变命令结果。
- 不把 `WorldEvent.GateChanged` 以 `Relay` 发给世界页（重复）。
- 不实现前端消费、不取消轮询（041）；不实现 observe（036）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.realtime.* ahc.services.social.* ahc.services.chat.* ahc.services.world.*"` | 全部通过，覆盖 E1–E19 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"`；`sbt "testOnly ahc.ContractSchemaSpec ahc.ContractToolsSpec"` | `openapi.json`、`ws-frames.schema.json`、`agent-skill/tools.json` 与 034 的 T **逐字节相同**；Spec 通过 | 三个文件的 SHA-256 对照 |
| A4 | `cd frontend; npm ci; npm run gen:api`；`npm run typecheck`；`npm test` | 0；生成物与 034 的 T 相同；全部通过（`liveReducer` 忽略 `Relay` 的用例仍通过） | 哈希清单、输出 |
| A5 | 空库启动真实后端。注册 A、B、C；B 配对取得 Agent 凭证 T。用轻量同源页面为 A 开一个 `/ws`、为 B 开两个（B1、B2）、C 开一个并让 C 走到 A 的视野外，记录全部帧（带时间戳）。curl 依次：① A 搭话 B；② B 接受；③ A、B 各发一条私聊；④ A 画圈（B 在圈内）；⑤ B 接受圈邀请；⑥ B 切为 Agent、T 调 `agent/gate` 开闸；⑦ A 发私聊，T 代表 B 回复 | 每一步的 `Relay` 在 HTTP 响应后 **1 秒内**到达 §5 规定的页、且只到这些页（C 一条都没有）；①④⑦ 之后 A 的页收到 `Status`（MP 下降）；⑥ 之后 B1、B2 为 Monitor 且收到⑦的两条 `Posted`；附件中 Cookie、凭证打码 | `rK-curl.txt`、`rK-ws-frames.txt`（每条 `Relay` 与对应 HTTP 响应的时间差表） |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- `EventBus` 的实现方式（为何不阻塞、如何丢最旧与计数）与 E2 的实测耗时。
- §2 受众表中每个发布点在代码中的位置（文件:行）；E17 的并发方式。
- A5 中每条 `Relay` 相对 HTTP 响应的延迟（最小 / 最大）。

## 9. 已裁定事项

1. **能看到圈的非成员也收到 `CircleChanged`**：同意，与 `circle/nearby` 的可见范围一致。
2. **`SocialApi.live`、`ChatApi.live`、`Gateway.live`、`Main.chatAndSocial` 追加带空实现默认值的参数**：同意，显式改冻结签名；已有调用处无需修改。
3. **`Status` 只在社交扣费（画圈、搭话、发消息）之后推送**：同意。穿越的 HTTP 响应本身返回 `SelfStatus`；034 的服务器推进路径中 MP 的变化随下一次 `Status` 体现，不在本工单处理。
4. **035 在 034 DONE 之后领取**（共用 `Main.scala`，并复用 034 的 `ViewRect`）：同意。
## 10. 澄清（v1.1，2026-12-01，D-028）

- `ConversationAccess` 追加 `private[ahc] def chargeWithNotification(actor, conversation): IO[Either[CommandError, IO[Unit]]]`（默认 = `charge` + 空通知）；`ChatApi.send` 在消息事务结束后、且确实扣费时执行一次通知；`Main` 的转发实例补该方法。
- A5：WS 帧相对 HTTP 响应的到达差值可以为负；要求只是最迟不晚于响应后 1 秒。
