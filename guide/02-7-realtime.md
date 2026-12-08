# 第 2.7 章 · realtime：事件总线与 WebSocket 网关

> 前面的模块都是“请求 → 响应”。realtime 负责另一个方向：**服务器主动告诉浏览器“有事发生了”**。它由两部分组成：
> - **EventBus**：进程内的发布/订阅。social、chat、world 只管往里扔事件，不关心谁在听。
> - **Gateway**：管理每个浏览器标签页的 WebSocket 连接，决定每个标签页的角色，把事件和位置推出去，并且**决定角色什么时候进入、离开世界**。
>
> 对应 README：§2.2（标签页角色）、§7.8（事件）、§8.7（WebSocket 帧）、§10（在场与闸门）。第 6 章会从零讲 WebSocket 是什么。

| 层 | 文件 | 行数 |
|---|---|---|
| objects | [Frames.scala](../backend/src/main/scala/ahc/services/realtime/objects/Frames.scala)（帧和事件）、[TabSessions.scala](../backend/src/main/scala/ahc/services/realtime/objects/TabSessions.scala)（标签页角色，纯函数）、[RosterView.scala](../backend/src/main/scala/ahc/services/realtime/objects/RosterView.scala)、[RealtimeTypes.scala](../backend/src/main/scala/ahc/services/realtime/objects/RealtimeTypes.scala) | 46 + 68 + 12 + … |
| api | [EventBus.scala](../backend/src/main/scala/ahc/services/realtime/api/EventBus.scala)、[Gateway.scala](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala) | 173 + 430 |
| routes | [WsRoutes.scala](../backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala)（握手） | 77 |
| tables | 没有 | — |

**Gateway.scala 是全项目并发最复杂的文件。** 建议先读 2.7.1–2.7.3 建立概念，再对着 2.7.4 的表格逐段读代码，不要从头硬啃。

---

## 2.7.1 帧：浏览器和服务器之间说的话

[Frames.scala](../backend/src/main/scala/ahc/services/realtime/objects/Frames.scala)。它们会被导出到 `contract/ws-frames.schema.json`，前端用 `gen-ws.mjs` 生成类型（第 1 章）。

**浏览器 → 服务器（只有两种）：**

| 帧 | 意思 |
|---|---|
| `Walk(dir)` | 我（Pilot 标签页）要往 N/E/S/W 走一格 |
| `TakeOver` | 我（Occupied 标签页）要接管操控 |

说话、搭话、画圈都**不走 WebSocket**，走普通 HTTP（有 CSRF、幂等键、统一错误格式）。WebSocket 只承载“走路”这种高频、丢了也无所谓的操作。

**服务器 → 浏览器：**

| 帧 | 什么时候发 |
|---|---|
| `Welcome(role, info, gate)` | 连接成功后第一帧：你的角色、地图和规则、闸门状态 |
| `Roster(avatars)` | **每 100 毫秒**：你视野内的所有角色（10Hz） |
| `Gone(account)` | 某人离开了你的视野或离开了世界 |
| `Status(self)` | 你自己的状态变了：位置、MP、HP、冷却、路线 |
| `Correction(tile, seq?)` | 权威回滚：序号不超过 `seq` 的 Walk 都处理完了，你在 `tile`；浏览器在这里重放之后发出的输入（066，2.3 节） |
| `GateChanged(gate)` | Agent 闸门的条件变了 |
| `RoleChanged(role)` | 你的标签页角色变了（被接管、托管切换） |
| `Relay(event)` | 一个和你相关的领域事件：新消息、邀请、圈变化、请示… |

**存活检测不用应用层的 ping**（[注释 #L29-L31](../backend/src/main/scala/ahc/services/realtime/objects/Frames.scala#L29)）：服务器每 20 秒发一个 WebSocket **协议层**的 Ping，浏览器自动回 Pong。好处是浏览器标签页在后台时，JS 定时器会被节流，但协议层的 Pong 不受影响，不会被误判掉线。

---

## 2.7.2 标签页角色：[TabSessions.scala](../backend/src/main/scala/ahc/services/realtime/objects/TabSessions.scala)

一个账号可以同时开好几个标签页。每个标签页有一个角色：

| 角色 | 含义 |
|---|---|
| `Pilot` | 托管设为“人类”时，**操控角色的那一个**标签页 |
| `Occupied` | 托管设为“人类”，但别的标签页在操控。可以点“接管” |
| `Monitor` | 托管设为 Agent 时的所有标签页（只看不动，可以聊天）；以及**主页**上的小地图（`?view=home`，D-059），永远是 Monitor |

规则（全部是纯函数，[TabSessionsSpec](../backend/src/test/scala/ahc/services/realtime/objects/TabSessionsSpec.scala) T1–T7 逐条测试）：
- 第一个打开的是 Pilot，之后的是 Occupied。
- 接管只交换两个标签页的角色，不改变“打开顺序”。
- Pilot 关掉时，最早打开的 Occupied 自动变成 Pilot。
- **最后一个标签页关掉时不立刻离开世界**，而是开始 **90 秒宽限期**（`presenceGraceSec`）。刷新页面、切网络不会让角色消失又出现。90 秒内重连，宽限期取消。

`presence(...)` 把“托管设置、打开的世界页数量、宽限期截止、Agent 上次活动时间”打包成 `Presence`，交给 world 的 `Presence.blockers` 算出闸门（2.3 节）。

---

## 2.7.3 EventBus：[EventBus.scala](../backend/src/main/scala/ahc/services/realtime/api/EventBus.scala)

```scala
enum BusItem:
  case Domain(audience: Set[AccountId], event: Event)   // 一个领域事件 + 该给谁看
  case SelfChanged(account: AccountId)                  // “这个人的 Status 变了，去重新读一下”

trait EventBus:
  def publish(audience, event): IO[Unit]
  def selfChanged(account): IO[Unit]
  def subscribeAll(capacity = 4096): Resource[IO, Stream[IO, BusItem]]   // 听所有事件（Gateway、agent 模块用）
  def subscribe(account, capacity = 256): Resource[IO, Stream[IO, Event]] // 只听和某人有关的
```

**核心设计：发布永远不阻塞。**
- 每个订阅者有一个**有上限的缓冲区**。满了就**丢掉最旧的一条**再放进新的，并计数、每 10 秒最多打一次警告日志（[append, #L155](../backend/src/main/scala/ahc/services/realtime/api/EventBus.scala#L155)）。
- 为什么不让发布者等？发布者是 social、chat 这些业务代码。如果一个慢的订阅者能拖住发布，一个人网卡了就会让所有人发不了消息。
- 整个“放入 + 淘汰 + 计数”是对 `Ref` 的**一次原子更新**，没有锁。等待中的读者用 `Deferred` 唤醒。
- `enqueue` 包在 `uncancelable` 里：事件一旦放进去，读者一定会被唤醒，即使发布者的 fiber 被取消了。

`EventBus.social(bus)` 和 `EventBus.chat(bus)`（[#L49-L59](../backend/src/main/scala/ahc/services/realtime/api/EventBus.scala#L49)）是适配器：把 social 和 chat 定义的“发布端口”接到总线上。social、chat **只依赖自己定义的小接口**（`SocialEvents`、`ChatEvents`），不依赖 realtime。又一个依赖倒置。

测试 E1–E5：每个匹配的订阅者都收到；300 条发布时慢订阅者只保留最新 256 条；单个发布者的 1000 条事件顺序不变；取消订阅后缓冲区被释放。

---

## 2.7.4 Gateway：[Gateway.scala](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala)

### 状态

```scala
State(
  accounts:  Map[AccountId, AccountTabs],   // 每个账号开了哪些标签页、什么角色、宽限期
  peers:     Map[ConnectionId, Peer],       // 每个连接：属于谁、发件箱、上次活动时间、最近的文本帧时间
  published, reconciling, busBlockers, activeAgents)   // 闸门发布相关的记账
```

### 每个连接一个发件箱 `Outbox`（[#L44-L60](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L44)）

- 一个**容量 128 的队列**。`tryOffer` 不等待：放不进去（浏览器读得太慢）就**直接用 1013 关闭这个连接**（1013 = “稍后再试”）。浏览器会重连，重连时拿到 Welcome + 完整状态，自然就同步了。
- 一个 `writer` 互斥锁：`sendBatch` 保证一组相关的帧（比如 `Gone` + `Roster`）连续进入队列，不会被别的帧插进中间。
- 注释说得很清楚：**一个卡住的浏览器不能拖住其他玩家，也不能让内存无限增长。**

### 生命周期：一个标签页从打开到关闭

| 步骤 | 代码 | 做什么 |
|---|---|---|
| 握手 | [WsRoutes.scala](../backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala) | 见 2.7.5 |
| 建连接 | [session, #L297](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L297) | 用 `Resource` 包住：`connect` 是获取，`disconnect` 是释放。**不管怎么断开（正常关、网络断、出错），`disconnect` 一定会执行** |
| 加入 | [connect, #L225](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L225) | 加账号锁；先处理到期的宽限期；`TabSessions.connect` 分配角色；`reconcile` |
| 收帧 | [receive, #L278](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L278) | 1 秒内超过 15 个文本帧 → 1008 关闭（G9）；解析不了 → 1003 关闭（G11）；Ping/Pong 只更新活动时间 |
| 走路 | [command, #L260](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L260) | 不是 Pilot 的 Walk 直接忽略（G4）。是的话调 `world.walk`，回 `Status(self, ack = 这一步的 seq)` 或 `Correction(tile, seq)`（066，G5b） |
| 断开 | [disconnect, #L243](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L243) | `TabSessions.disconnect`；最后一个标签页就设宽限期；`reconcile` |

### 核心：`reconcile`（[#L179](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L179)）

每次“标签页变了、托管变了、宽限期到了、Agent 活跃度变了”，都调用它。它做的事可以概括成一句：**算出“现在角色应不应该在世界里”，然后让现实和它一致。**

```
gate = 当前闸门
应该在线 =
   托管给 Agent → 闸门全开（有世界页或宽限期内 + Agent 60 秒内活动过 + 人类没接管）
   托管给人类   → 有标签页，或在宽限期内
如果应该在线但不在 → world.enter
如果不该在线但在   → world.leave
重新分配标签页角色（托管切换时）
给新连接发 Welcome + Status；给所有标签页发 RoleChanged / GateChanged
发布 ControlChanged / GateChanged 到总线（agent 模块靠它唤醒 wait、地图靠它换颜色）
```

**加锁顺序：先 Gateway 的账号锁，再 world 的账号锁**（[#L89 注释](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L89)）。world 从不回调 Gateway，所以不会反过来加锁，不会死锁。

`whileReconciling` 在 reconcile 期间给账号打个标记。`agentSeen`（每次 Agent 请求都会调）先走一条**不加锁的乐观路径**：如果闸门没变、也没人在 reconcile，就直接返回；否则才加锁重算（[#L107-L124](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L107)）。这是为了让 Agent 的高频请求不用每次都排队抢锁。

### 后台任务（[tasks, #L415](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L415)）

| 任务 | 频率 | 做什么 |
|---|---|---|
| `deliver` | 总线一有事件 | `Domain` 事件 → 包成 `Relay` 帧，发给受众的**所有**标签页。`SelfChanged` → 加账号锁、读最新 Status、发出去。`GateChanged` 不走 Relay（它有专门的帧） |
| `rosters` | 每 100 毫秒 | 对每个连接：算视野内的角色 → 发 `Gone`（上次有、这次没有的）+ `Roster`。顺便为正在走路的人刷新 `Status`（同一个账号上一次刷新没完成就跳过） |
| `pings` | 每 20 秒 | 给每个连接发协议层 Ping |
| `sweep` | 每秒 | 45 秒没有任何回应的连接 → 1001 关闭（G10）；宽限期到了 → reconcile（离开世界）；Agent 超时 → 重算闸门 |

`sweep` 用 `Supervisor` 为每个账号**单独**跑一个任务，并且同一账号同时最多一个。一个账号的 `world.leave` 慢了，不会拖住其他账号。

---

## 2.7.5 握手：[WsRoutes.scala](../backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala)

`GET /ws` 升级成 WebSocket 之前要过四道检查：

1. **Origin 必须是我们自己的网页**（线上：等于 `AHC_PUBLIC_ORIGIN`；局域网：和 Host 一致）。WebSocket 不受浏览器同源策略保护，不检查 Origin 的话，别的网站可以用你的 Cookie 连上来（第 6 章详讲，这叫 CSWSH）。
2. **不能带 `Authorization` 头**：WebSocket 只给人类的网页用，Agent 不能连。
3. **必须恰好有一个会话 Cookie**。
4. Cookie 对应的必须是 Human 凭证。

都通过后才建立连接，`?view=home` 表示是主页上的小地图（永远 Monitor）。

`AHC_WALK_TRACE=true` 打开一个调试开关：每次走路请求和 Status 回复都打一行带时间的日志，用来排查“走路卡顿”（m4.5 时用过）。

---

## 2.7.6 一条消息怎么到对方屏幕上

把 2.5 和本章连起来（也是 00 总览那张表的后半段）：

```
chat.send 提交事务
 └─ publishPosted → access.audience(会话) = [A, B]
     └─ ChatEvents.posted → EventBus.publish({A, B}, Chat(Posted(msg)))
         ├─ Gateway 的 subscribeAll → deliver → Relay 帧 → A 和 B 的每个标签页的 Outbox → WebSocket
         │     └─ 前端 wsClient.ts 收到 → useRelaySync 更新聊天窗口
         └─ agent 模块的 subscribeAll → route → Triage → B 的信箱 → B 的 Agent 正在等的 wait 被唤醒
```

---

## 2.7.7 测试

| 文件 | 覆盖 |
|---|---|
| [EventBusSpec.scala](../backend/src/test/scala/ahc/services/realtime/EventBusSpec.scala) | E1–E5（见 2.7.3），并发发布时每次淘汰只计一次 |
| [TabSessionsSpec.scala](../backend/src/test/scala/ahc/services/realtime/objects/TabSessionsSpec.scala) | T1–T7 角色与宽限期（正好 90 秒到期）；托管切换；主页永远是 Monitor |
| [GatewaySpec.scala](../backend/src/test/scala/ahc/services/realtime/GatewaySpec.scala) | G1–G11：Welcome 顺序、Occupied、接管、宽限期重连、到期离开、视野、限速 1008、Ping/超时、1003；C3–C6：50 个并发玩家各走 20 步、宽限期截止那一刻重连 50 次 |
| [RelaySpec.scala](../backend/src/test/scala/ahc/services/realtime/RelaySpec.scala) | E6–E18：搭话/私聊只推给双方；圈事件推给成员和旁观者；扣费后 1 秒内推 Status；**事务回滚时只在锁释放后推扣费**；发布端口抛异常不影响业务结果；10 人并发发 200 条圈消息零丢失 |
| [AgentAvatarSpec.scala](../backend/src/test/scala/ahc/services/realtime/AgentAvatarSpec.scala) | Agent 托管下的进出世界；重启后读回托管和 HP，但没有 Agent 活动时不会“复活”角色（L12） |

---

## Review 时盯住什么

- **`WsRoutes` 直接读了环境变量**（[#L21](../backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala#L21) 的 `sys.env.get("AHC_WALK_TRACE")`），违反了 2.0 节“配置只从 `AppConfig` 读”的约定。它只是个调试开关，影响很小，但应该挪进 `AppConfig`。
- **帧没有序号。** EventBus 的缓冲区满了会悄悄丢最旧的事件，浏览器不知道自己漏了。目前靠两件事兜底：Outbox 满了直接 1013 断开（重连会全量同步）；Roster 每 100 毫秒全量发一次（位置自动纠正）。聊天消息自带会话内序号，所以情况好一些：收件箱的未读数按序号差计算（[relay.ts#L121-L123](../frontend/src/pages/world/WorldPage/functions/relay.ts#L121)），打开的会话每 30 秒还会重新拉一次历史，丢掉的消息最迟 30 秒内补上。**邀请、圈变化这类事件没有序号**，丢了只能等下一次整体刷新（重连、或别的事件触发 `refreshSocial`）。这是 pkusimulator 对比里提到的“帧没有 seq”的缺口，上线前值得补。（走路这一条已经在 066 补上：Walk 带 `seq`，`Status` 回带 `ack`，`Correction` 回带 `seq`，见 2.3 节。）
- **Roster 每 100 毫秒发全量，哪怕没有任何变化。** 每个连接每秒 10 帧 × 视野内人数。局域网没问题；上线后人多、跨地域时，带宽和服务器 CPU 会随“在线人数 × 视野人数”增长。优化方向：只发变化（增量）、静止时降频。
- **多实例部署时这一层要重做。** EventBus 和 Gateway 的状态都在单个进程的内存里。两台服务器上的玩家互相收不到事件。上线时如果要多实例，需要换成 Redis/NATS 之类的外部总线（第 6 章讨论）。
- **改动 `reconcile` 时一定跑 GatewaySpec 的 C4**（宽限期截止那一刻重连 50 次）。这是历史上出过竞争 bug 的地方，`whileReconciling` 和 `agentSeen` 的乐观路径都是为它加的。

## 练习

1. 一个人开了 3 个标签页（托管为人类），关掉了第 1 个（Pilot）。剩下两个的角色分别是什么？由哪个函数决定？
2. 为什么 Outbox 满了要断开连接，而不是丢掉这一帧继续？（提示：想想丢掉一个 `Gone` 帧会怎样。）
3. 浏览器标签页切到后台 5 分钟，JS 定时器被节流到每分钟一次。这个连接会被服务器判定超时吗？为什么？
4. 在 RelaySpec 里找到“E12 a rolled-back message insert…”这个测试，用自己的话解释它在防什么问题。（提示：结合 2.5 节“扣费放在事务里”。）
