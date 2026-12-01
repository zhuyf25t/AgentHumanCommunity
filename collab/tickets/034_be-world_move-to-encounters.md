# 034 · `move-to`：A* 寻路、服务器 10 Hz 推进与途中遭遇（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-world |
| 依赖 | **033 DONE**（`AgentState`、`OnlineAvatar.agent`、托管 = Agent ⇔ 角色在世界中；`teleport` 的"凭证种类与托管一致"检查）；**037 DONE**（契约链 031 → 032 → 037 → **034**；`ContractExport` 写出 `agent-skill/tools.json`，`ContractToolsSpec` 的 D1–D7）；032 ✔（闸门、`world.delegation`）；031 ✔（Agent 凭证）；019 ✔（`KeyedLocks`、`online` 映射、`snapshotAll` 批次）；005 ✔（`Vitals.chargeWalk`、`Vitals.regenMp`）；004 ✔（`WalkGrid`）；000 ✔（`MoveTicket`、`Encounter`、`EncounterSeq`，均为 [FROZEN]） |
| 契约 | ✱ 改 `contract/openapi.json`、生成物与 `agent-skill/tools.json`；M4 契约链的第四张 |
| 版本 | v1（2026-11-30）。**033 与 037 都 DONE 之前不得领取** |

## 1. 目标

README §2.4"Agent 不做逐帧移动"：Agent 在视野内选一个可行走的目标格调用 `POST world/move-to`，服务器用 A* 规划路径，由 world 的 10 Hz tick 以正常步速推进，浏览器（Monitor 与旁观者）通过既有的 10 Hz `Roster` 看到平滑行走。路径推进过程中进入视野的其他玩家记为 `Encounter`（账号内递增序号、未确认最多 200 条），并提供内部接口 `encounters(account, ack)` 供 036 的 observe 使用。

**不做**（明确留给后续工单）：observe 端点与遭遇的对外暴露（036）；EventBus、走路扣费后推 `Status`（035）；限流（042）；前端（040）。

## 2. 背景与已定规则

- README §2.3（"走路永不因 MP 不足被拒：按走过的格数扣费，扣到 0 为止"；`mpPerTileWalked` = 0.5）、§2.4（move-to、遭遇、`ack`、200 条上限、重启后遭遇丢失可接受）、§7.4（`MoveTicket(steps, arriveAt)`、`Encounter(seq, accountId, at, seenAt)`）、§8.3（`POST world/move-to {target: Tile} → MoveTicket`，"目标须在视野内、可行走、≤ `agentMoveMaxSteps` 步"）、§8.x"10 Hz tick 推进 Agent 路径、记录遭遇"、§11"Agent 移动由服务器模拟"。规则数值：`walkSpeedTilesPerSec` = 2.5、`agentMoveMaxSteps` = 48、`viewHalfWidth` = 16、`viewHalfHeight` = 10。
- **谁能调用**（§9 第 1 条）：只有**托管 = Agent 的角色**有路径。Agent 凭证、托管 = Agent → 受理；人类 Cookie 且托管 = Agent → 403 `Forbidden("delegatedToAgent")`（与 033 的 `teleport` 一致）；Agent 凭证但托管 = Human（只出现在"通过闸门后人类恰好接管"的竞态里）→ 423 `Paused([HumanControl])`；人类 Cookie 且托管 = Human → 403 `Forbidden("keyboardControl")`（人类的 Pilot 用 WASD 由浏览器先行移动，服务器推进的路径会与之冲突）。检查在 world 账号锁内进行。
- **校验顺序**（全部在账号锁内，失败时状态不变、旧路径保留）：① 角色不在世界中 → 409 `Conflict("notInWorld")`；② 凭证种类与托管（上一条）；③ 目标格中心不在**视野矩形**内（以当前位置为中心，`|dx| ≤ viewHalfWidth` 且 `|dy| ≤ viewHalfHeight`，与 `RosterView.visible` 相同的口径）→ 400 `Invalid("target", "目标须在视野内")`；④ 目标格不可行走 → 400 `Invalid("target", "目标格须可行走")`；⑤ 没有 ≤ `agentMoveMaxSteps` 步的路径 → 400 `Invalid("target", "48 步内无可达路径")`（数字取自规则）。
- **寻路**（纯函数 `world/objects/PathFinder`）：在 `WalkGrid` 上从当前位置所在格到目标格做 A*。**8 邻接**，直走代价 1、斜走代价 √2；**不切角**：斜走要求两个相邻的正交格都可行走。启发函数为八方向距离（octile）。**确定性**：开放集按 `(f, h, y, x)` 升序出队，邻居按 N、E、S、W、NE、SE、SW、NW 的固定顺序展开；同一输入永远返回同一条路径。"步数" = 路径上的移动次数（不含起点格），> `maxSteps` 即视为无路径（搜索在 g 超过上限时剪枝）。起点格 = 目标格 → 空路径。
- **路径与回执**：受理后，路径的航点是各格中心（`Tile.center`）的列表；第一段从**当前精确位置**出发（不先回到起点格中心）。`MoveTicket.steps` = 航点数；`arriveAt` = now + 全程欧几里得长度 / `walkSpeedTilesPerSec`（估计值，只用于 Agent 决定何时再观察）。新的 `move-to` 替换旧路径；目标即当前格 → `MoveTicket(0, now)` 并清空旧路径。
- **推进**（`WorldApi.advance`，Main 每 100 ms 调用一次；测试直接调用并控制时钟）：对每个有路径的在线角色，在**该账号锁内**：`dt = now − pathAt`，可行进距离 `d = walkSpeedTilesPerSec × min(dt, 0.5 秒)`（单次最多补 0.5 秒，停顿后不瞬移）；沿航点前进 `d`，越过的航点出队；`pos` 更新到折线上的点；MP 先按 `Vitals.regenMp` 结算再 `Vitals.chargeWalk(mp, 实际行进距离)`（永不拒绝，扣到 0 为止）；`pathAt = now`；走完最后一个航点 → 位置精确等于目标格中心，路径清空。推进不改 `allowance`（Agent 角色不走 `Step`）。
- **路径作废**：新的 `move-to`；`teleport`；托管切回 Human（033 的 `setDelegation` 把 `agent` 置 `None`，路径随之消失）；闸门关闭使角色离开世界（`leave` 移除在线项）。重新进入世界时没有路径。
- **遭遇**：
  - 只在**路径推进期间**记录：受理 `move-to` 时，把此刻视野内的其他在线账号集合记为 `inView`（这些人**不**算遭遇）；之后每次 `advance` 推进该角色时（包括走完最后一格的那一次），计算视野内的其他在线账号集合 `now`，`now − inView` 中每个账号记一条 `Encounter(seq, accountId, at = 对方当前位置所在格, seenAt = now)`，然后 `inView = now`。对方离开视野后再进入会再记一次。路径清空后不再记录。自己不算；人类与 Agent 都算。
  - 序号 `EncounterSeq` 账号内从 1 开始递增，按对方 `accountId` 升序分配同一 tick 内的多条。
  - **缓冲与在线状态无关**：遭遇与"下一个序号"保存在 world 内部另一张按账号的映射里（不放在 `OnlineAvatar` / `AgentState` 中），因此离开世界、闸门抖动、托管来回切换都**不**丢失未确认的遭遇，序号也不回退；只有 `ack` 删除，服务重启时清空（README §2.4、§10）。
  - 上限 200 条：超出时丢弃序号最小的。
  - 内部接口 `encounters(account, ack)`：先删除 `seq ≤ ack` 的条目（`ack` 缺省则不删），再按 `seq` 升序返回剩余的全部；同一个 `ack` 重复调用返回相同结果。
- **视野判定**放在 world（`world/objects/ViewRect`，纯函数，与 `RosterView.visible` 同一口径）；world 不依赖 realtime。`RosterView` 不改。
- **锁与数据库**：`advance` 先无锁读取"有路径的账号"列表与全体位置的快照，再逐个账号取锁推进；遭遇用的他人位置来自同一 tick 的快照（误差 ≤ 一个 tick，可接受）。`move-to` 与 `advance` 都不访问数据库；位置由既有的 `snapshotAll` / `leave` 持久化。锁顺序不变（网关 → world，world 不回调网关）。
- **推送**：不新增帧。旁观者与该账号的 Monitor 页通过既有 10 Hz `Roster` 看到位置变化（`Roster` 不含自己——Monitor 页看自己的角色由 040 处理）；走路扣费后不推 `Status`（035）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/objects/PathFinder.scala`（新建，§4.1）
- `backend/src/main/scala/ahc/services/world/objects/ViewRect.scala`（新建，§4.1）
- `backend/src/main/scala/ahc/services/world/objects/AgentState.scala`（只追加路径字段，§4.1；`settle` 不变）
- `backend/src/main/scala/ahc/services/world/objects/AvatarState.scala`（只追加 `MoveToRequest`）
- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（`trait` 追加 §4.2 的三个方法；`live` 内实现；`m0Placeholder` 补全）
- `backend/src/main/scala/ahc/services/world/routes/WorldRoutes.scala`（追加 `world/move-to`）
- `backend/src/main/scala/ahc/Main.scala`（启动 `advance` 的 100 ms 定时任务，随服务资源启停，与 026 的 sweep 同样的写法）
- 测试：`backend/src/test/scala/ahc/services/world/objects/PathFinderSpec.scala`（新建）、`backend/src/test/scala/ahc/services/world/MoveToSpec.scala`（新建）；其他 Spec 中的 `WorldApi` 替身（`SocialSpec`、`CircleSpec`、`GatewaySpec`、`GateSpec`、`AgentAvatarSpec` 等）只补全新增的三个方法；`ContractToolsSpec` 只在固定的期望清单里追加 `world.move-to`（若有）；**不改已有用例的断言**
- `contract/openapi.json`、`frontend/src/generated/**`、`agent-skill/tools.json`（生成物）
- `collab/reports/034_rK.md`、`collab/reports/attachments/034/**`

不得修改：`Movement.scala`、`Vitals.scala`、`WalkGrid.scala`、`Space.scala`、`Avatar.scala`（`MoveTicket`、`Encounter`、`AvatarView`、`SelfStatus`）、`WorldTypes.scala`、`GameRules.scala`、`RosterView.scala`、`Gateway.scala`、`TabSessions.scala`、`Frames.scala`、`Auth.scala`、`V1` / `V2` 迁移（不加迁移）、`ws-frames.schema.json`（逐字节不变）、前端源码。

## 4. 冻结的类型与签名

### 4.1 world/objects

```scala
package ahc.services.world.objects

final case class MoveToRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]

object PathFinder: // [FROZEN]
  /** 从 from 所在格到 to 的最短 8 邻接路径（不切角、确定性），不含起点格；超过 maxSteps 或不可达 → None；from 格 = to → Some(Nil)。 */
  def find(grid: WalkGrid, from: Tile, to: Tile, maxSteps: Int): Option[List[Tile]]

object ViewRect: // [FROZEN]
  /** 与 RosterView.visible 同一口径：|dx| ≤ viewHalfWidth 且 |dy| ≤ viewHalfHeight。 */
  def contains(viewer: Pos, target: Pos, rules: GameRules): Boolean

final case class AgentState( // 033 的类型，追加三个字段（带默认值，033 的调用点不变）
    hp: Hp, hpAt: Timestamp,
    path: List[Pos] = Nil,              // 剩余航点（格中心），按顺序
    pathAt: Option[Timestamp] = None,   // 上次推进的时刻；无路径时 None
    inView: Set[AccountId] = Set.empty  // 路径推进期间上一 tick 视野内的其他账号
)
```

### 4.2 WorldApi

```scala
package ahc.services.world.api
trait WorldApi: // [FROZEN] 追加
  /** §2 的校验与受理；替换旧路径。 */
  def moveTo(actor: Actor, target: Tile): IO[Either[CommandError, MoveTicket]]
  /** 推进全部有路径的角色一个 tick（时刻取自 world 的时钟）；记录遭遇。Main 每 100 ms 调用一次。 */
  def advance: IO[Unit]
  /** 先删除 seq ≤ ack 的遭遇，再按 seq 升序返回剩余全部。内部接口，036 使用；不访问数据库。 */
  def encounters(account: AccountId, ack: Option[EncounterSeq]): IO[List[Encounter]]
```

`m0Placeholder`：`moveTo` → `Left(Conflict("notInWorld"))`；`advance` → `IO.unit`；`encounters` → `Nil`。

### 4.3 端点

`WorldRoutes` 追加 `POST api/v1/world/move-to`：输入 `MoveToRequest`，输出 `MoveTicket`，`Auth.credentials` + `auth.authenticate`（032 的闸门照常作用于 Agent 凭证），`errorOut(CommandError.output)`，标签 `world` 与 `agent-tool`。工具名为 `world.move-to`（按 037 的命名规则生成；若生成规则给出不同的名字，以生成结果为准并在回执中列出）。description 用 037 的 `AgentText` 拼接，须满足 037 的 D1–D7：以 CSRF 说明开头；写明"须在世界中"、"目标须在视野内（以你为中心左右各 16 格、上下各 10 格）、可行走、48 步以内"、"每走一格消耗 0.5 MP，MP 不足也不会被拒绝，扣到 0 为止"、"服务器以每秒 2.5 格推进，`arriveAt` 是预计到达时刻"、"新的 move-to 会取代旧路径；穿越会取消路径"。

## 5. 行为规格（`PathFinderSpec` 为纯函数；`MoveToSpec`：真实数据库 + `WorldApi.live` + 可控时钟，`advance` 由测试逐次调用；需要 HTTP / 闸门的用例经真实 `ApiRouter.httpApp` + `Gateway.live`，Agent 凭证用 031 的配对取得；**不使用真实时间的 sleep 驱动推进**）

| # | 场景 | 期望 |
|---|---|---|
| M1 | `PathFinder`：空旷地直线 5 格；绕过一堵墙；目标被围死；起点 = 目标；斜穿两块障碍的夹缝（切角）；同一输入调用 100 次 | 5 步直线；绕行且最短（总代价最小）；`None`；`Some(Nil)`；不走切角路径；100 次结果完全相同 |
| M2 | `PathFinder` 的步数上限：最短路径恰 48 步 / 49 步 | 前者返回 48 个格；后者 `None` |
| M3 | `ViewRect.contains`：dx = 16 / 16.01、dy = 10 / 10.01 | 前两者在内、后两者不在 |
| M4 | **受理**：托管 Agent、闸门打开，Agent 凭证 `move-to` 向东 10 格（空旷） | 200 `MoveTicket(10, now + 4 s)`；`world.avatars` 中位置尚未改变 |
| M5 | **校验**：dx = 17；目标是建筑格；被围死的可行走格；角色不在世界中（直接调 `WorldApi.moveTo`） | 400 `Invalid("target", 目标须在视野内)`；400 `Invalid("target", 目标格须可行走)`；400 `Invalid("target", …无可达路径)`；`Conflict("notInWorld")`；四种情况旧路径都保留、位置与 MP 不变 |
| M6 | **调用者**：人类 Cookie + 托管 Agent；人类 Cookie + 托管 Human；Agent 凭证 + 托管 Human（直接调 `WorldApi.moveTo` 制造竞态） | 403 `Forbidden("delegatedToAgent")`；403 `Forbidden("keyboardControl")`；`Paused([HumanControl])`；三者都没有路径 |
| M7 | **推进**：M4 之后时钟每次 +100 ms 调 `advance` 10 次 | 位置沿 x 轴前进 2.5 格（误差 1e-9）；MP = 按 `Vitals.regenMp` 结算后再扣 `0.5 × 2.5`；路径剩余 7–8 个航点 |
| M8 | **到达**：继续推进直到超过 `arriveAt` | 位置**精确**等于目标格中心；路径清空、`pathAt = None`；再推进位置不变、MP 只按恢复变化 |
| M9 | **补帧上限**：推进中时钟一次跳 2 秒再 `advance` | 本次只前进 1.25 格（0.5 秒的量） |
| M10 | **MP 为 0 照走**：把 MP 设为 0、关闭恢复的影响（时钟步长足够小），推进 1 秒 | 位置照常前进；MP 始终 ≥ 0 |
| M11 | **折线**：绕墙路径（含斜走）推进全程 | 每次 `advance` 后的位置都在相邻两航点的线段上；全程每个采样点所在格都可行走（用 `Movement.segmentClear` 检查相邻两次位置） |
| M12 | **作废**：推进途中分别 ① 再发一次 `move-to` 到另一目标；② Agent `world/teleport`；③ 人类切回 Human；④ Agent 超时使角色离开世界后再进入 | ① 新回执、按新路径推进；② 路径清空、位置为穿越目标；③ 之后 `advance` 不再移动该角色、`controller = Human`；④ 再进入后没有路径、停在离开时的位置 |
| M13 | **遭遇**：A（Agent）开始 `move-to` 时 B 已在视野内、C 在视野外；推进途中 C 进入视野；随后 C 离开再进入；D 在 A 路径结束后才进入视野 | B 不产生遭遇；C 产生 seq 1，再进入产生 seq 2（`at` 为 C 当时的格、`seenAt` 为该 tick 时刻）；D 不产生遭遇；A 自己从不出现 |
| M14 | **同 tick 多条**：一个 tick 内 E、F 同时进入视野 | 两条连续序号，按 `accountId` 升序分配 |
| M15 | **ack**：已有 seq 1–5；`encounters(None)`；`encounters(Some(3))` 两次；`encounters(Some(99))` | 1–5；两次都返回 4–5；返回空 |
| M16 | **缓冲与在线无关**：有未确认遭遇时让 A 离开世界、切换托管两次、再进入并产生新遭遇 | 旧遭遇仍在；新遭遇序号接着增长（不回到 1） |
| M17 | **上限**：制造 205 条未确认遭遇 | 只剩 seq 6–205 |
| M18 | **持久化**：推进途中 `snapshotAll`；推进途中 `leave` | 库中位置为当时的折线位置（不是起点或目标） |
| M19 | **并发**：A 推进途中，20 个并发 `move-to`（不同目标）与 `snapshotAll`、`advance`、托管切换交错 | 无死锁（5 秒内完成）；最终只有一条路径且对应某一个成功的回执；在线映射中 A 最多 1 项；位置始终在可行走格 |
| M20 | **闸门抖动**：推进途中用可控时钟让 Agent 超时（角色离开）再请求（角色进入）20 次 | 无死锁；每次重新进入都没有路径；遭遇缓冲不丢、序号单调 |
| M21 | **旁观者看到平滑行走**：观察者 O 的世界页在 A 附近；A `move-to` 后测试驱动 `advance` 与网关 `Roster` | O 收到的 `Roster` 中 A 的位置单调前进、相邻两帧位移 ≤ 0.25 格 + 1e-9；A 的 `controller` 为 `Agent` |
| M22 | **托管 Human 回归** | `WorldSpec`、`GatewaySpec`、`GateSpec`、`AgentAvatarSpec` 既有用例照常通过（只补替身）；`advance` 对没有路径的角色不做任何改变 |
| M23 | **工具清单** | `agent-skill/tools.json` 含 `world.move-to`，输入 / 输出 Schema 引用 `Tile` / `MoveTicket`，错误分支含 400 / 403 / 409 / 423；`ContractToolsSpec` 全部通过（D1–D7） |

## 6. 禁止事项

- 不改 `Movement`、`Vitals`、`WalkGrid`、`RosterView`、`MoveTicket`、`Encounter`、`EncounterSeq`、帧契约；不加迁移；不新增帧。
- 不实现 observe、遭遇的 HTTP 暴露、EventBus、走路后推 `Status`、限流、前端。
- 不在 `Ref.modify` 的函数里访问数据库（019 的规则）；`advance` 不得一次持有多个账号锁；不反转锁顺序。
- 推进不得因 MP 不足停止（README §2.3）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤（C5 自 044 起带预热，见 [D-023](../shared/decisions.md)）；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.world.* ahc.services.realtime.* ahc.ContractToolsSpec"` | 全部通过，覆盖 M1–M23；`WorldSpec`、`GatewaySpec`、`GateSpec`、`AgentAvatarSpec` 既有用例照常通过 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` 运行两次；`sbt "testOnly ahc.ContractSchemaSpec ahc.ContractToolsSpec"` | 三个生成文件两次逐字节相同；`openapi.json` 相对 037 的 T 只多 `POST /api/v1/world/move-to` 一条操作（及 `MoveToRequest` 的 schema）；`ws-frames.schema.json` 与 037 的 T 逐字节相同；`tools.json` 只多 `world.move-to` 一项；Spec 通过 | 三个文件的 SHA-256；结构化差异摘要；`world.move-to` 的完整条目 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次；`npm run typecheck`；`npm test` | 0；两次生成逐字节相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端。人类 H 注册、配对取得 Agent 凭证 T；观察者 O 注册。用轻量同源页面为 H 开一个 `/ws`、为 O 开一个 `/ws`，O 用 `Step` 走到 H 出生点附近（视野内），记录 O 收到的全部帧（带时间戳）。按顺序：① H 切为 Agent；② T 调 `agent/gate`（闸门打开，H 的角色进入世界）；③ T `move-to` 到东方 10 格的可行走格（200，记录 `MoveTicket`）；④ 等待到 `arriveAt` 后 1 秒，期间 O 的 `Roster` 中 H 的位置单调前进；⑤ T `move-to` 到视野外（400 `Invalid`）、到建筑格（400）；⑥ H 的 Cookie `move-to`（403 `delegatedToAgent`）；⑦ T `move-to` 后立即 `world/teleport`（路径作废，O 看到 H 停在穿越目标）；⑧ H 切回 Human，T `move-to`（423 `HumanControl`） | 每步状态码与响应体符合 §2、§5；④ 中 O 收到的 H 位置序列单调、末位置等于目标格中心、用时与 `arriveAt` 相差 ≤ 0.3 秒；附件中 Cookie 与凭证打码 | `rK-curl.txt`、`rK-ws-frames.txt`、④ 的位置—时间表 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空（证明提交的 `tools.json` 等生成物与生成结果一致） | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- `PathFinder` 的出队与展开顺序、切角判定；`advance` 的锁取法（逐账号）与位置快照的来源。
- 遭遇缓冲的存放位置与清理时机；M16、M19、M20 的并发方式与结果。
- `world.move-to` 在 `tools.json` 中的完整条目与 description 全文。
- A5 ④ 的位置—时间表与 `arriveAt` 的偏差。

## 9. 已裁定事项（D-024）

1. **`move-to` 只对托管给 Agent 的角色有效**：人类用键盘行走（客户端预测与服务端路径会冲突）；人类凭证 → 403 `delegatedToAgent`（托管给 Agent 时）或 `keyboardControl`（托管给人类时）。README §8.3 已把该行改为"A"。
2. **8 邻接、对角线算 1 步、禁止切角**：同意。
3. **遭遇缓冲放在 `AgentState` 之外**（离开世界或切换托管不丢失未确认遭遇）：同意，偏离 M4 规划的措辞但更合理。
4. **每次推进最多补 0.5 秒**：同意，与前端 018 的上限一致。
## 10. 澄清（v1.1，2026-12-01，D-026）

- 白名单追加 `backend/src/test/scala/ahc/ContractToolsSpec.scala`（**只**在期望清单中追加 `world.move-to` 对应的工具名并更新 T10 的基线说明；不删改其他条目与断言）。`world/move-to` 的 description 须满足 037 的 D1–D7（CSRF、MP 费用、前置条件）。A3 追加：`agent-skill/tools.json` 两次导出逐字节相同，且相对 037 只新增这一个工具。

## 11. 澄清（v1.2，2026-12-01，D-027）

- A5 起点：步骤 ① 之前 H 在 Human 托管下穿越到 (61,32)，之后从 (61,32) 向东走到 (71,32)；O 照常在出生点附近；其余步骤与 0.3 秒门槛不变。
- 契约增量包括 `MoveToRequest` 与 `MoveTicket` 两个 Schema；`ContractToolsSpec` 只追加这条路径与这两个 Schema。
