# 第 2.3 章 · world：位置、移动、MP/HP、托管闸门

> world 是**唯一把核心状态放在内存里**的模块：谁在世界里、站在哪一格、正往哪走、还剩多少蓝。数据库只是它的存档。读懂这一章，就读懂了“游戏”部分。
>
> 对应 README：§2.1–2.4（玩法规则）、§7.4（world 类型）、§8.3（world API）、§18.2（按格移动）。

| 层 | 文件 | 行数 |
|---|---|---|
| objects | 16 个文件，下面按主题分组讲 | 约 670 |
| api | [WorldApi.scala](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala) | 526 |
| routes | [WorldRoutes.scala](../backend/src/main/scala/ahc/services/world/routes/WorldRoutes.scala) | 92 |
| tables | [WorldTables.scala](../backend/src/main/scala/ahc/services/world/tables/WorldTables.scala) | 59 |

**建议的读法：** 先读 2.3.1 的“规则数值”和 2.3.2 的类型，然后**只读纯函数**（Movement、Vitals、Presence、Vision、PathFinder）。这些函数都可以脱离服务器单独理解。最后再看 WorldApi 是怎么把它们串起来、处理并发的。

---

## 2.3.1 所有数值都在一张表里：GameRules

[GameRules.scala#L57-L91](../backend/src/main/scala/ahc/services/world/objects/GameRules.scala#L57) 是整个游戏的“调参面板”。前端和 Agent 通过 `GET /world/info` 拿到同一份数值，**谁都不在自己代码里写死这些数**。

| 类别 | 参数 | 当前值 |
|---|---|---|
| 蓝（MP） | 上限 / 每秒回复 / 每走一格 | 100 / 4 / 0.5 |
| 花费 | 画圈 / 搭话 / 发消息 / 驱赶 | 15 / 8 / 1 / 10 |
| 穿越 | 基础 + 每格 × 距离，封顶 | 20 + 0.1 × 距离，≤ 60 |
| 血（HP，仅 Agent） | 上限 / 每分钟回复 / 每次驱赶伤害 / 被打倒后的社交冷却 | 100 / 6 / 25 / 300 秒 |
| 距离 | 视野半径 / 互动 / 驱赶 / 圈半径 | 10 / 4 / 3 / 4 格 |
| 移动 | 速度 / 一次寻路最多 | 每秒 4 格 / 40 步 |
| 社交 | 邀请有效期 / 圈成形时限 / 成圈人数 / 临时好友时长 | 600 秒 / 90 秒 / 3 人 / 24 小时 |
| 连接 | WS 心跳 / 断线判定 / 关页后宽限 / Agent 掉线判定 | 20 / 45 / 90 / 60 秒 |

**改数值只改这一处。** 注释写着“字段冻结；数值可在调参工单中修改”。

---

## 2.3.2 objects：类型怎样排除非法状态

### 角色的两种形态

[Avatar.scala](../backend/src/main/scala/ahc/services/world/objects/Avatar.scala)：

```scala
enum Controller:
  case Human            // 人类操控：没有 HP 字段
  case Agent(hp: Hp)    // Agent 托管：才有 HP

final case class AvatarView(accountId, tile, facing, controller)   // 别人能看到的
final case class SelfStatus(avatar, mp, socialCooldownUntil, route) // 只有自己能看到的
```

- **“人类操控的角色不会受伤”是由类型保证的**：`Controller.Human` 根本没有 `hp` 字段，代码想扣人类的血都写不出来。
- MP 只在 `SelfStatus` 里，所以别人看不到你还剩多少蓝。

内部状态 [AvatarState.scala](../backend/src/main/scala/ahc/services/world/objects/AvatarState.scala) 比对外形态多很多字段：
- `stride`：当前正在迈的这一步（从哪格到哪格、何时到达）。
- `queued`：迈步途中收到的后续方向，**按顺序排队，最多 4 个**（066，约一秒的输入）。网络抖动或浏览器卡顿时，几个 Walk 挤进同一步也不会丢；再多就算刷帧，原地停下并回滚。每个排队项都带着自己的 Walk 序号。
- `walkSeq`：最近收到的 Walk 序号，由浏览器给每一步递增编号（066）。
- `path` / `target`：寻路剩下的路线。
- `correction`：一个 `Rewind(tile, seq)`，即权威回滚点。意思是“序号不超过 seq 的输入都处理完了，你在 tile”。浏览器在 tile 上**重放**之后发出的输入，而不是简单地把人拉回去。
- `lastFree`：上一个没人占的格子。

这些都是 `private[ahc]`，**不会出现在任何接口里**。

### 地图与视线

- [WalkGrid.scala](../backend/src/main/scala/ahc/services/world/objects/WalkGrid.scala)：7 种地形，其中草地、小路、马路、广场能走，建筑、树林、水不能走。地图由 OSM 数据生成（`scripts/map/`）。
- [Vision.scala](../backend/src/main/scala/ahc/services/world/objects/Vision.scala)：半径 10 格的圆，再用 **Bresenham 直线算法**检查视线：中间隔着建筑或树林就看不见。为了对称（我看得见你，你也看得见我），正反两个方向只要有一条通就算可见（[#L38](../backend/src/main/scala/ahc/services/world/objects/Vision.scala#L38)）。前端用同一套算法画“视线雾”，两边由测试向量 `vision.json` 锁成一致。
- [PathFinder.scala](../backend/src/main/scala/ahc/services/world/objects/PathFinder.scala)：四方向 **A\*** 寻路。点击地面寻路时**只能走当前看得见的格子**，最多 40 步。

### 纯函数：规则本身

| 文件 | 做什么 | 要点 |
|---|---|---|
| [Movement.scala](../backend/src/main/scala/ahc/services/world/objects/Movement.scala) | 迈步、排队、寻路跟随、按时间推进 | `walk`：没在迈步就立刻走（[#L43](../backend/src/main/scala/ahc/services/world/objects/Movement.scala#L43)），迈步途中就排队。`stepFrom`：目标格走不通**只拒绝这一步**，回滚序号用这一步自己的，后面排队的步子从同一格接着试（[#L55](../backend/src/main/scala/ahc/services/world/objects/Movement.scala#L55)）。`advance`：到时间的步子落地、扣 0.5 MP，再取出排队的下一步（[#L73](../backend/src/main/scala/ahc/services/world/objects/Movement.scala#L73)） |
| [Vitals.scala](../backend/src/main/scala/ahc/services/world/objects/Vitals.scala) | MP 回复、走路扣蓝、穿越费用、花费 | `spend` 蓝不够时返回 `NotEnoughMp(需要, 现有)`（[#L22-L24](../backend/src/main/scala/ahc/services/world/objects/Vitals.scala#L22)） |
| [AgentState.scala](../backend/src/main/scala/ahc/services/world/objects/AgentState.scala) | HP 按整数恢复 | 只消耗“换来整数 HP”的那部分时间，零头留到下次，不会因为反复读取而多回血或少回血 |
| [Presence.scala](../backend/src/main/scala/ahc/services/world/objects/Presence.scala) | **Agent 闸门** | 见 2.3.4 |
| [BodyPlanner.scala](../backend/src/main/scala/ahc/services/world/objects/BodyPlanner.scala) | Agent 的“身体模式”：闲逛、找人群、跟随某人、留在圈里、去某地 | Agent 只说“找人群”，具体每一步由服务器替它规划（README §18.3 的三层结构） |

**MP 是“惰性结算”的。** 服务器不会每秒给所有人加蓝。它记下“上次结算的时间 `vitalsAt`”，等到有人读取或花费时，再按经过的秒数一次性补上（`Vitals.regenMp`）。这样不管在线多少人，都没有额外的计算开销。

---

## 2.3.3 api：内存里的世界和并发

### 状态放在哪

[WorldApi.live#L96-L103](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L96)：

```scala
online      <- Ref.of(Map[AccountId, OnlineAvatar])   // 在世界里的所有角色
delegations <- Ref.of(Map[AccountId, ActorKind])      // 托管设置的缓存
lastSeen    <- Ref.of(Map[AccountId, Timestamp])      // 每个 Agent 最近一次请求的时间
changes     <- Queue.unbounded[BodyNotice]            // 给 agent 模块的通知：被打、视野变化、身体模式结束
locks       <- KeyedLocks.create[AccountId]           // 每个账号一把锁
```

### 并发怎么保证正确：两层保护

1. **每个账号一把锁**（[KeyedLocks.scala](../backend/src/main/scala/ahc/shared/KeyedLocks.scala)）：同一个人的所有操作（走路、穿越、花蓝、离开）排队执行，不同人之间互不阻塞。锁用完就回收，不会无限增长。
2. **`Ref.modify` 原子更新**：读取整个世界、算出新状态、写回，这三步是一个原子操作。别人的角色在算的过程中不会被改掉。

[#L236](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L236) 的注释是一条重要规矩：**数据库绝不在 `Ref.modify` 里访问**。`modify` 的函数在冲突时可能被重试，里面如果有副作用（写库），就会被执行两次。

**驱赶同时涉及两个人**（[#L339-L379](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L339)），需要拿两把锁。代码按账号 ID 的字典序决定先锁谁（[#L344](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L344)）。如果 A 驱赶 B 的同时 B 驱赶 A，两边都会先锁 ID 小的那个人，就不会出现“各拿一把、互相等待”的**死锁**。

### 主要操作

| 方法 | 谁调用 | 做什么 |
|---|---|---|
| `enter` | 网关判定“这个人应该在世界里”时 | 从库里读存档（没有就在出生点新建），找最近的空格放下（[#L246](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L246)）。判定规则在 [Gateway.scala#L187-L192](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L187)：人类模式下，有页面开着或还在 90 秒宽限内，就在世界里；Agent 模式下，闸门全开才在世界里 |
| `walk` | 浏览器按方向键（WS 帧 `Walk`） | 先补算到期的步子，再迈新的一步。被拒绝时返回 `Corrected(格子)`（[#L274](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L274)）。Agent 托管中的角色不接受键盘输入 |
| `moveTo` | 点击地面 / Agent 的 `move-to` | A\* 寻路，返回步数和预计到达时间 `MoveTicket`（[#L381](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L381)） |
| `advance` | **每 100 ms 一次**（Main 里的后台循环） | 两件事：① 把到时间的步子按到达时间顺序落地；② 给每个 Agent 跑一次身体规划，并检查“视野里的人变了没有”（[#L404](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L404)） |
| `teleport` | 穿越按钮 | 按距离扣蓝，瞬间移到目标格 |
| `repel` | 人类驱赶 Agent | 只限人类、只能打 Agent、3 格以内且看得见、扣 10 蓝、打 25 血。血打空了送回出生点，300 秒内不能社交。同时记下“谁看见了”（[#L367](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L367)），用于通知旁观者 |
| `spend` | chat、social 扣蓝 | 例如发消息扣 1 蓝。`spendGroupMessage` 允许不在世界里的人在群里发言，这时直接从数据库存档里扣（[#L453](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L453)） |
| `setDelegation` | 人类切换“交给 Agent / 收回” | 切换时停下当前移动，把 MP、HP 结算后写库（[#L171](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L171)） |
| `leave` | 同一套判定变为“不该在世界里”时（例如人类关页超过宽限；Agent 模式下闸门关上） | 存档后从内存移除（[#L491](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L491)） |
| `snapshotAll` | 每 30 秒、关服时 | 把所有在线角色写回数据库（[#L505](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L505)） |

**存档的一个细节**：`snapshotAll` 给每批快照发一个唯一编号 `batch`。真正写库前，再检查这个角色的编号是不是还是这一批（[#L516-L523](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L516)）。如果在等数据库锁的期间这个人离开了，或者已经有更新的快照，旧快照就放弃写入，避免用旧数据覆盖新数据。

---

## 2.3.4 Agent 闸门：三个条件都满足，Agent 才能动

[Presence.blockers](../backend/src/main/scala/ahc/services/world/objects/Presence.scala#L26) 是一个纯函数，输入 `Presence`（4 个字段）和当前时间，输出“阻断原因”列表：

| 阻断原因 | 什么时候成立 | 怎么解除 |
|---|---|---|
| `NoWorldPage` | 主人没有开着任何游戏页面，并且关页后的 90 秒宽限已过 | 主人打开世界页或主页 |
| `AgentOffline` | Agent 超过 60 秒没有发过任何请求 | Agent 发任意请求（`Auth` 每次都会调 `agentSeen`） |
| `HumanControl` | 托管设置是“人类” | 主人在浏览器点“交给我的 Agent” |

**列表为空，Agent 才能活动。** 三个条件互相独立，可以同时成立，所以返回的是列表而不是单个值。

为什么阻断原因由服务器算好再下发（`AgentGate(presence, blockers)`），而不是让前端和 Agent 自己算？因为这样计时规则只写一遍，不会出现前端认为“可以动”、服务器却认为“不能动”的情况。README §7.0 把这条列为“派生数据不下发”规则的例外。

谁维护 `Presence` 的各个字段：
- `worldPages`、`browserGraceUntil`：realtime 网关在页面连上和断开时报告（第 2.7 节）。
- `agentLastSeen`：`Auth` 每次处理 Agent 请求时报告。
- `delegation`：只能由人类通过 `POST /world/delegation` 修改。

---

## 2.3.5 routes 和 tables

[WorldRoutes.scala](../backend/src/main/scala/ahc/services/world/routes/WorldRoutes.scala) 只有 5 个 HTTP 端点：

| 端点 | 谁能调 |
|---|---|
| `GET /world/info` | **不需要登录**（地图元数据 + 全部规则数值） |
| `POST /world/teleport`、`/world/move-to` | 人或 Agent（各自只能在自己的操控模式下用） |
| `POST /world/repel`、`/world/delegation` | 只限人类 |

走路（`Walk`）**不走 HTTP**，走 WebSocket 帧，因为它太频繁了（第 2.7 节）。

[WorldTables.scala](../backend/src/main/scala/ahc/services/world/tables/WorldTables.scala) 只操作一张表 `avatars`：位置、托管设置、MP、HP、结算时间、社交冷却。`loadOrCreate` 用 `INSERT … ON CONFLICT DO NOTHING` 再 `SELECT`，保证第一次进入世界时一定有一行。

---

## 2.3.6 测试

| 测试 | 保证 |
|---|---|
| [MovementSpec](../backend/src/test/scala/ahc/services/world/objects/MovementSpec.scala)、[PathFinderSpec](../backend/src/test/scala/ahc/services/world/objects/PathFinderSpec.scala)、[VitalsSpec](../backend/src/test/scala/ahc/services/world/objects/VitalsSpec.scala)、[AgentStateSpec](../backend/src/test/scala/ahc/services/world/objects/AgentStateSpec.scala)、[WalkGridSpec](../backend/src/test/scala/ahc/services/world/objects/WalkGridSpec.scala) | 纯函数规则：撞墙、排队、寻路最短、MP/HP 结算不多不少 |
| [WorldSpec](../backend/src/test/scala/ahc/services/world/WorldSpec.scala)（24 项） | 进出世界、托管切换、驱赶、存档 |
| [MoveToSpec](../backend/src/test/scala/ahc/services/world/MoveToSpec.scala)（22 项） | 寻路的各种拒绝原因、路线被取代、到达时间 |
| [BodyPlannerSpec](../backend/src/test/scala/ahc/services/world/BodyPlannerSpec.scala) | Agent 身体模式 |
| [VisionSpec](../backend/src/test/scala/ahc/services/world/objects/VisionSpec.scala) | 视线，和前端共用 `vision.json` |

---

## Review 时盯住什么

- **新的状态修改**是否在账号锁里？是否在 `Ref.modify` 里偷偷访问了数据库或发了消息？
- **新的“需要两个人”的操作**是否按 ID 顺序加锁？
- **新的数值**是否加进了 `GameRules`，而不是写死在代码里？
- **内存状态和数据库的一致性**：新加的字段如果需要持久化，`save`、`loadOrCreate`、迁移文件三处都要改。漏掉的话，服务器重启后这个字段就丢了。
- 小观察：`GameRules` 现在是常量 `GameRules.default`。调参需要重新编译、重启服务器。将来想在线调参，需要改成从配置读。

## 练习

1. 你按住 D 键往右走，正前方被别人占了。服务器在哪一行决定拒绝？浏览器怎样被拉回原位？（提示：`correction` → `takeCorrection` → WS 帧 `Correction`。）
2. 一个人 10 分钟没上线，再上线时 MP 是多少？是哪个函数算的？
3. 主人关掉了所有浏览器页面，他的 Agent 多久之后会被 `Paused` 拦下、角色从世界里消失？依据是哪几个数值、哪几行代码？
4. 为什么 `advance` 要把到期的步子按“到达时间 + ID”排序后再处理？（提示：两个人同时想走进同一格。）
