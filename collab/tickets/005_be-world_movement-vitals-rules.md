# 005 · 移动与蓝条规则（纯函数）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | be-world |
| 依赖 | 000（DONE：`GameRules`、`Pos`、`Tile`、`Mp`、`Timestamp`、`CommandError`）。**不依赖 004**：可行走性以函数 `Tile => Boolean` 传入 |
| 版本 | v1（2026-11-29） |

## 1. 目标

把 M1 需要的世界规则写成可单元测试的纯函数：蓝条恢复与结算、穿越费用、人类 `Step` 上报的校验（速度 + 穿墙）。009（在线世界状态）与 010（WebSocket 网关）只调用它们，不再各自实现规则。

## 2. 背景与已定规则（Claude 决定，README §2.3、§2.4、§9 同步更新）

- **蓝条持续恢复**：每秒恢复 `mpRegenPerSec`，封顶 `mpMax`（不区分静止与移动；走路每格 0.5、步速 2.5 格/秒，走路时净值仍为正）。
- **走路永不因蓝不足被拒**：走路按 `mpPerTileWalked × 实际走过的格数` 扣费，扣到 0 为止。穿越、画圈、搭话等仍要求足额，不足返回 `NotEnoughMp(required, current)`。
- **穿越费用**：`teleportBaseCost + teleportCostPerTile × 距离`，封顶 `teleportMaxCost`；距离为当前位置到目标格**中心**的欧几里得距离（格）。
- **Step 校验（取代 README 第一轮的"walkSpeed × Δt × 1.2"）**：10 Hz 上报的 Δt 抖动很大，逐帧比较会误判。改为"移动额度"令牌桶：额度以 `walkSpeedTilesPerSec × 1.2` 格/秒累积，上限为 1 秒的量（2.5 × 1.2 = 3 格）；每个 Step 消耗其位移长度；位移超过当前额度 → 拒绝。并且位移线段上每隔 0.25 格的采样点、以及终点所在的格，都必须可行走（不能穿墙、不能出地图）。被拒时位置回到起点（服务器发 `Correction(from)`），额度不扣。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/objects/Vitals.scala`（新建）
- `backend/src/main/scala/ahc/services/world/objects/Movement.scala`（新建）
- `backend/src/test/scala/ahc/services/world/objects/VitalsSpec.scala`（新建）
- `backend/src/test/scala/ahc/services/world/objects/MovementSpec.scala`（新建）
- `collab/reports/005_rK.md`、`collab/reports/attachments/005/**`

与 001、002、004、006 均无重叠。

## 4. 冻结的类型与签名

```scala
package ahc.services.world.objects

object Vitals: // [FROZEN]
  /** 从 since 到 now 持续恢复，封顶 mpMax；now 早于 since 时原样返回。 */
  def regenMp(mp: Mp, since: Timestamp, now: Timestamp, rules: GameRules): Mp
  /** 走路扣费：tilesWalked × mpPerTileWalked，最低扣到 Mp.zero，永不失败。tilesWalked < 0 视为 0。 */
  def chargeWalk(mp: Mp, tilesWalked: Double, rules: GameRules): Mp
  /** 穿越费用：base + perTile × from.distanceTo(to.center)，封顶 teleportMaxCost。 */
  def teleportCost(from: Pos, to: Tile, rules: GameRules): Mp
  /** 足额扣费；不足 → Left(CommandError.NotEnoughMp(required = cost, current = mp))。 */
  def spend(mp: Mp, cost: Mp): Either[CommandError, Mp]

/** 移动额度（令牌桶）。内部类型，不出现在 API 中。 */
final case class MoveAllowance(tiles: Double, at: Timestamp) // [FROZEN]

/** 一次 Step 的裁决。内部类型，不出现在 API 中。 */
enum StepVerdict: // [FROZEN]
  case Accepted(to: Pos, walked: Double)       // walked = 本次位移长度（格），用于 chargeWalk
  case Rejected(reason: StepRejection)         // 位置回到起点，额度不扣

enum StepRejection: // [FROZEN]
  case TooFast   // 位移超过当前额度
  case Blocked   // 线段经过或终点落在不可行走的格（含地图外）

object Movement: // [FROZEN]
  val sampleSpacing: Double = 0.25
  /** 额度上限 = walkSpeedTilesPerSec × 1.2 × 1 秒。 */
  def capacity(rules: GameRules): Double
  /** 新进入世界（或穿越落地）时的额度：满额。 */
  def fresh(now: Timestamp, rules: GameRules): MoveAllowance
  /** 按时间累积额度，封顶 capacity；now 早于 at 时不变。 */
  def refill(allowance: MoveAllowance, now: Timestamp, rules: GameRules): MoveAllowance
  /** 线段 from→to 上每隔 sampleSpacing 的采样点（含两端）所在的格都可行走。 */
  def segmentClear(from: Pos, to: Pos, walkable: Tile => Boolean): Boolean
  /** 先 refill，再判断：Blocked 优先于 TooFast。返回裁决与之后的额度（Accepted 时扣除位移，Rejected 时只 refill）。 */
  def checkStep(from: Pos, to: Pos, allowance: MoveAllowance, now: Timestamp, rules: GameRules,
                walkable: Tile => Boolean): (StepVerdict, MoveAllowance)
```

`Timestamp` 只有毫秒精度与 `instant` 访问器；时间差用 `java.time.Duration.between(a.instant, b.instant).toMillis / 1000.0` 计算，不要给 `SharedTypes` 增加方法（它属于已冻结的 000 文件）。

## 5. 行为规格（测试必须逐条覆盖，数值用 `GameRules.default`）

| # | 输入 | 期望 |
|---|---|---|
| V1 | `regenMp(Mp(10), t, t+2.5s)` | `Mp(20)` |
| V2 | `regenMp(Mp(95), t, t+10s)` | `Mp(100)`（封顶） |
| V3 | `regenMp(Mp(10), t, t-1s)` | `Mp(10)` |
| V4 | `chargeWalk(Mp(1), 4.0)` | `Mp.zero`（4 × 0.5 = 2 > 1，扣到 0，不失败） |
| V5 | `chargeWalk(Mp(10), 4.0)` | `Mp(8)` |
| V6 | `teleportCost(Pos(0.5,0.5), Tile(30,40))` | 20 + 0.1 × 50 = `Mp(25)` |
| V7 | `teleportCost(Pos(0,0), Tile(99,74), rules.copy(teleportCostPerTile = Mp(1)))` | 原值 20 + 1 × ≈124.3 > 60 → 封顶 `Mp(60)` |
| V8 | `spend(Mp(5), Mp(8))` | `Left(NotEnoughMp(Mp(8), Mp(5)))` |
| M1 | 满额 3 格，`checkStep(Pos(10.5,10.5) → Pos(12.5,10.5))`，全图可走 | `Accepted(to, 2.0)`，额度剩 1.0 |
| M2 | 满额，一次位移 3.5 格 | `Rejected(TooFast)`，额度仍为满额 |
| M3 | 额度 0，`now = at + 400ms`，位移 1.0 格 | 额度先补到 1.2，`Accepted`，剩 0.2 |
| M4 | 抖动：10 次 Step，Δt 交替 50 ms / 150 ms，每次位移 = 2.5 × Δt | 全部 `Accepted` |
| M5 | 持续超速：满额起步，每 100 ms 位移 0.5 格（5 格/秒），持续 3 秒 | 每步净消耗 0.2 格额度，第一次 `TooFast` 出现在 2 秒以内，之后仍持续出现 `TooFast` |
| M6 | 只有 x = 11 这一列不可走；`Pos(10.5,10.5) → Pos(12.5,10.5)`（终点可走、位移 2 格在额度内） | `Rejected(Blocked)` |
| M7 | 终点在地图外（walkable 对负坐标返回 false） | `Rejected(Blocked)` |
| M8 | 既超速又穿墙 | `Rejected(Blocked)`（Blocked 优先） |

## 6. 禁止事项

- 不读写 `Ref`、不做 IO：两个对象都是纯函数。
- 不依赖 `WalkGrid`（004 的类型）；只接收 `Tile => Boolean`。
- 不修改 `GameRules`、`SharedTypes`、`Space.scala`。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 退出码 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.world.objects.VitalsSpec ahc.services.world.objects.MovementSpec"` | 全部通过；用例名与 §5 的 V1–V8、M1–M8 一一对应 | 测试摘要与用例名列表 |
| A3 | `sbt test`（按 runbook 启动 Postgres） | 全部通过 | 测试摘要 |

## 8. 回执要求

- 回执头部写明受测提交 T（完整 SHA）与干净工作区证明。
- 写出 M5 中第一次 `TooFast` 出现在第几步。
