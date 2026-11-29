# 009 · 在线世界状态、真实地图与穿越（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | be-world |
| 依赖 | 004（DONE：`MapLoader`、`LoadedMap`、`WalkGrid`）；005（DONE：`Vitals`、`Movement`、`StepVerdict`）；007（DONE：`Auth`、`Actor`、CSRF、解码失败处理）；008（DONE：`ApiRouter` 五参数签名）；001（DONE：表 `avatars`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

后端持有真实的世界状态：`world/info` 返回大礼堂地图的真实元数据；人类角色可以进入 / 离开世界、上报移动（经 `Movement` 裁决）、穿越（扣 MP）；位置与蓝条快照写入 `avatars`。本工单**不**实现 WebSocket（010 调用这里的 `enter` / `leave` / `step`）。

## 2. 背景与已定规则

- README §2.3（蓝条持续恢复；走路扣到 0 为止；其他行为足额）、§2.4（穿越费用公式；目标须可行走）、§7.4（`Controller`、`SelfStatus`、内部类型）、§8.3（`world/teleport`；内部接口）、§9（Step 校验）、§10（`avatars` 只在离开世界时与每 30 秒写快照；MP 用 `(mp, vitals_at)` 存储，重连时按时间补算）、决策 D-013。
- **内存状态**：`Ref[IO, Map[AccountId, AvatarState]]`；`AvatarState(pos: Pos, mp: Mp, vitalsAt: Timestamp, allowance: MoveAllowance)` 是 `world/objects` 内部类型，不出现在 API 中。所有状态推进用 `Ref.modify` 原子完成；数据库写在 `modify` 之外。
- **蓝条结算**：任何读取或修改前，先 `mp = Vitals.regenMp(mp, vitalsAt, now)`、`vitalsAt = now`。
- **进入世界**：`avatars` 中没有该账号 → 在出生格中心出生，`mp = mpMax`、`hp = hpMax`、`delegation = 'human'`，**立即**插入一行；有 → 位置取保存的格子中心，按 `vitals_at` 到现在补算 MP。已在世界中 → 原样返回当前状态（幂等）。保存的格子若已不可行走（地图更新）→ 改在出生格。
- **人类角色的 `Controller` 恒为 `Human`**（托管切换是 M4）。
- 时钟可注入（测试用），默认 `Timestamp.now`。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/objects/AvatarState.scala`（新建：`AvatarState`、`StepResult`、`TeleportRequest`）
- `backend/src/main/scala/ahc/services/world/objects/Movement.scala`（**只**按 §4.3 补 `[FROZEN]` 标记，评审 005_r1）
- `backend/src/main/scala/ahc/services/world/tables/WorldTables.scala`（新建）
- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（扩展 trait；`live` 新签名；`m0Placeholder` 保留；`import` 移到文件头，评审 004_r1）
- `backend/src/main/scala/ahc/services/world/routes/WorldRoutes.scala`（追加 `teleport`；`info` 不变）
- `backend/src/main/scala/ahc/infrastructure/AppConfig.scala`（追加 `mapPath`）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`（删除 008 留下的四参数重载）
- `backend/src/main/scala/ahc/Main.scala`（装配：读地图、建世界、每 30 秒快照）
- `backend/src/test/scala/ahc/services/world/WorldSpec.scala`（新建）
- `backend/src/test/scala/ahc/infrastructure/MapLoaderSpec.scala`（只把 `WorldApi.live(map)` 的用法改为新签名）
- `backend/src/test/scala/ahc/services/identity/IdentitySpec.scala`（只改用五参数 `ApiRouter.httpApp`）
- `contract/openapi.json`、`frontend/src/generated/**`（重新导出 / 生成）
- `frontend/e2e/m0-world.spec.ts`（**只**按 §4.4 补丁改一行）
- `collab/reports/009_rK.md`、`collab/reports/attachments/009/**`

不得修改：`Vitals.scala`、`Movement.scala` 的逻辑、`WalkGrid.scala`、`MapLoader.scala`、`V1__init.sql`、`frontend/src/**`（生成物除外）、其他 e2e 文件。与 012 不重叠（012 只改前端页面与 `contract.ts`）。

## 4. 冻结的类型、签名与精确补丁

### 4.1 类型与接口

```scala
package ahc.services.world.objects
final case class AvatarState(pos: Pos, mp: Mp, vitalsAt: Timestamp, allowance: MoveAllowance) // [FROZEN] 内部类型

enum StepResult: // [FROZEN] 内部类型，供 010 转成 ServerFrame
  case Moved(self: SelfStatus)       // 被接受：新位置与扣费后的蓝条
  case Corrected(pos: Pos)           // 被拒：回到上一个被接受的位置

final case class TeleportRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]
```

```scala
package ahc.services.world.api
trait WorldApi: // [FROZEN]
  def info: IO[WorldInfo]
  def enter(account: AccountId): IO[SelfStatus]
  /** 写快照后移出世界；不在世界中 → 什么也不做。 */
  def leave(account: AccountId): IO[Unit]
  /** 不在世界中 → Left(Conflict("notInWorld"))。 */
  def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]]
  /** 不在世界中 → Conflict("notInWorld")；目标在地图外或不可行走 → Invalid("target", …)；MP 不足 → NotEnoughMp。成功后额度重置为满额。 */
  def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]]
  def selfStatus(account: AccountId): IO[Option[SelfStatus]]
  /** 把所有在世界中的角色写入 avatars（格子 = pos.tile，mp 为结算后的值）。 */
  def snapshotAll: IO[Unit]

object WorldApi:
  val m0Placeholder: WorldApi   // 保留：其余方法返回 Conflict("notInWorld") 或空操作，只供不需要世界的测试使用
  def live(map: LoadedMap, xa: Transactor[IO], clock: IO[Timestamp] = Timestamp.now): IO[WorldApi] // [FROZEN] 取代 004 的 live(map)

final case class AppConfig(host: Host, port: Port, publicOrigin: String, db: DbConfig, cookieSecure: Boolean,
                           mapPath: java.nio.file.Path) // [FROZEN] AHC_MAP_PATH，默认 ../assets/map/m0-auditorium.tmj
```

### 4.2 端点

`POST api/v1/world/teleport`：`securityIn(Auth.credentials)`、`jsonBody[TeleportRequest]`、输出 `SelfStatus`、`errorOut(CommandError.output)`；标签 `world` 与 `agent-tool`；中文 `summary` 与写给 Agent 看的 `description`（说明费用公式、需要在世界中、目标须可行走）。

### 4.3 精确补丁：`Movement.scala` 只加标记

在下面四行行尾各追加 ` // [FROZEN]`，其余字节不变：
`final case class MoveAllowance(...)`、`enum StepVerdict:`、`enum StepRejection:`、`object Movement:`。

### 4.4 精确补丁：`frontend/e2e/m0-world.spec.ts`

后端改为真实地图后出生点是 (61, 35)：

```diff
-  await expect(byId("minimap-coords")).toHaveText("(50, 37)");
+  await expect(byId("minimap-coords")).toHaveText("(61, 35)");
```

## 5. 行为规格（`WorldSpec` 逐条覆盖；数据库用独立测试 schema，时钟用可控的 `Ref[IO, Timestamp]`）

| # | 场景 | 期望 |
|---|---|---|
| W1 | `info` | `version m0-auditorium-20261129`、100×75、`spawn (61,35)`、`rules = GameRules.default` |
| W2 | 首次 `enter` | `pos = (61.5, 35.5)`、`mp = 100`、`controller = Human`；`avatars` 新增一行 `(61, 35, 'human', 100, 100)` |
| W3 | 重复 `enter` | 返回相同状态，`avatars` 仍一行 |
| W4 | `step` 合法 2 格 | `Moved`，`mp = 100 − 2 × 0.5 + 回蓝`（按时钟计算，封顶 100） |
| W5 | `step` 撞进大礼堂（`Building`） | `Corrected(上一个被接受的位置)`，MP 不变 |
| W6 | 不在世界中 `step` / `teleport` | `Conflict("notInWorld")` |
| W7 | `teleport` 到可走格 | MP 减少 `Vitals.teleportCost(pos, target)`；`pos = target.center`；之后立即走一步满额 3 格内的 `step` 被接受 |
| W8 | `teleport` 到 `Building` 格 / 地图外 | `Invalid("target", …)`，状态不变 |
| W9 | MP 不足的 `teleport`（先连续穿越耗尽） | `NotEnoughMp(required, current)`，状态不变 |
| W10 | `leave` 后时钟前进 10 秒再 `enter` | 位置为离开时所在格子的中心；MP 按 10 秒回蓝补算（不刷满） |
| W11 | `snapshotAll` | 所有在世界中的角色的格子与 MP 写入 `avatars` |
| W12 | HTTP：未登录 `teleport` → 401；不带 CSRF → 403；已登录但不在世界中 → 409；请求体非法 → 400 `Invalid` | 如左 |
| W13 | 并发：同一账号 20 个并发 `step` | 无异常；最终位置是某个被接受的位置；MP 不为负 |

## 6. 禁止事项

- 不实现 WebSocket、视野 Roster、Agent 移动或托管切换（010 / M2 / M4）。
- 不在 `Ref.modify` 里执行数据库操作。
- 不新增依赖。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.world.* ahc.infrastructure.MapLoaderSpec ahc.services.identity.*"` | 全部通过，覆盖 W1–W13 | 用例名列表 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` | 新增 `POST /api/v1/world/teleport`（带 `agent-tool`）与 `TeleportRequest`；`ContractSchemaSpec` 通过 | 路径与组件列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次 | 0；逐字节相同 | 哈希清单 |
| A5 | `npm run typecheck`；`npm test` | 0；全部通过 | 输出 |
| A6 | 空库启动 `sbt run` 与 `npm run dev`：`curl /api/v1/world/info` | 返回真实地图元数据（版本 `m0-auditorium-20261129`、spawn (61,35)） | 响应体 |
| A7 | 同一环境运行 `npx playwright test`（全部 e2e：`m0-world`、`m1-map`、`m1-auth`） | 全部通过；世界页不再显示 `map-error` | 测试输出；`rK-world-real-map.png`（登录后的世界页） |
| A8 | A7 覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件 | 工作区干净 | `status` 输出 |
| A9 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写明 `snapshotAll` 在 `Main` 中如何每 30 秒运行、以及进程退出时是否执行一次。
