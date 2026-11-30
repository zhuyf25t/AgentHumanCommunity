# 033 · Agent 角色生命周期：随闸门进出世界、`Controller.Agent(hp)` 与 Monitor 标签页（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-world + be-realtime |
| 依赖 | **032 DONE**（`WorldApi.delegation` / `setDelegation` / `agentSeen` / `agentLastSeen`；`Gateway.agentSeen` / `setDelegation`；网关"最近推送的阻断原因"与 sweep 中的 Agent 超时检查；`TabSessions.presence(s, delegation, agentLastSeen)`）；009 / 019 ✔（`WorldApi.enter` / `leave` / `snapshotAll`、`online` 映射、`KeyedLocks`）；010 ✔（`TabSessions`、`TabRole`、`RoleChanged`、`Welcome`）；000 ✔（`Controller.Agent(hp)`、`Hp`、`GameRules.hpMax` / `hpRegenPerMin`）；[D-021](../shared/decisions.md)（`AvatarState` 不改，新增内部类型 `AgentState`） |
| 契约 | **不改契约**（HTTP 与 WS 契约逐字节不变；`RoleChanged`、`Controller.Agent` 已在帧契约中）；不在 M4 契约链上 |
| 版本 | v1（2026-11-30）。**032 DONE 之前不得领取**（共用 `Gateway`、`TabSessions`、`WorldApi`） |

## 1. 目标

让 README §2.2 的"角色在世界中的可见性"成立：

- **托管 = Agent**：闸门打开 ⇔ 角色在世界中，`AvatarView.controller = Agent(hp)`；闸门关闭（`AgentOffline` / `NoWorldPage` / 切回 `HumanControl` 之外的任何阻断）→ 角色离开世界，位置、MP、HP 保存。该账号的**所有**标签页都是 `Monitor`：没有 Pilot，`Step` 与 `TakeOver` 不起作用，人类的 `world/teleport` 被拒绝。
- **托管 = Human**：与 M1–M3 完全相同（浏览器在场含宽限期 ⇔ 角色在世界中；第一个标签页是 Pilot，其余 Occupied；`controller = Human`）。
- **切换**：Human → Agent 时所有标签页收到 `RoleChanged(Monitor)`；Agent → Human 时第一个标签页收到 `RoleChanged(Pilot)`、其余 `RoleChanged(Occupied)`。角色在世界中的状态随之按上面两条重新对齐。
- HP 从 `avatars.hp` 读取，按 `hpRegenPerMin` 恢复到 `hpMax`；M4 没有扣减来源（驱赶在 M5）。

**不做**（明确留给后续工单）：`move-to`、路径、遭遇（034）；EventBus、`WorldEvent.ControlChanged` 的发布、HTTP 扣费后推 `Status`（035）；observe（036）；任何前端（040）。本工单之后，Agent 角色在世界中**不会自己移动**——Agent 只能用已有的 `world/teleport`（闸门打开时）改变位置。

## 2. 背景与已定规则

- README §2.2（托管与标签页角色表；"托管为 Agent 时，闸门打开 ⇔ 角色在地图上；闸门关闭时角色离开世界（位置保存）……不会残留'幽灵角色'"）、§2.3（HP 只在 `Controller.Agent`，人类角色不可被攻击）、§7.4（`Controller`、`AvatarView`、`SelfStatus`）、§7.8（`Welcome` 不携带 `SelfStatus`：角色在世界中时紧接着发一条 `Status`；`RoleChanged` 用于"被接管、托管切换"）、§9（Agent 入场流程："闸门打开 → 角色自动进入世界"，没有"申请进入"这一步）。
- **`AvatarState` 不改**（[FROZEN]，D-021）。新增内部类型 `world/objects/AgentState.scala`：

  ```scala
  /** Agent 托管中的角色才有的内部状态。034 会在这里追加路径与遭遇缓冲。 */
  final case class AgentState(hp: Hp, hpAt: Timestamp)
  object AgentState:
    /** 按 hpRegenPerMin 恢复整数 HP，封顶 hpMax；只消耗整点对应的时间，余数保留在 hpAt 之后。 */
    def settle(s: AgentState, now: Timestamp, rules: GameRules): AgentState
  ```

  本工单**只放 HP**；路径与遭遇由 034 追加字段（届时 034 的白名单包含本文件）。
- **world 内部表示**：`WorldApi.live` 的私有 `OnlineAvatar` 追加 `agent: Option[AgentState]`。`Some` ⇔ 托管为 Agent ⇔ `controller = Agent(agent.hp)`；`None` ⇔ `Controller.Human`。`avatars`、`status`、`selfStatus`、`spend`、`step`、`teleport` 返回的 `AvatarView` 一律由它决定 `controller`。
- **HP 的持久化**：`WorldTables.loadOrCreate` 额外读出 `hp`；`leave` 与 `snapshotAll` 在保存 `AvatarState` 的同一事务中，对托管为 Agent 的在线角色把 `AgentState.settle(_, now).hp` 写回 `avatars.hp`。载入时以 `vitals_at` 作为 `hpAt`（离线期间 HP 与 MP 一样恢复）。托管为 Human 的在线角色不写 `hp`（保持库中值）。
- **`setDelegation`（032 已有）扩展**：在 world 账号锁内，若角色在线：Human → Agent 时从库中读 `hp`（锁内、`Ref.modify` 之外）并置 `agent = Some(AgentState(hp, vitalsAt))`；Agent → Human 时先把结算后的 `hp` 写库，再置 `agent = None`。角色不在线时只更新缓存与库（032 原行为）。
- **`enter` 扩展**：读 world 的 `delegation` 缓存决定新角色的 `agent` 字段（Agent → `Some(AgentState(hp, since))`）。
- **网关的对齐函数**（`Gateway.live` 内部，私有）`reconcile(account, now)`，在**网关账号锁内**执行，幂等：
  1. 取 `delegation = world.delegation(account)`、当前 `AccountTabs` 与闸门；
  2. 期望在世界中：托管 = Agent → `blockers.isEmpty`；托管 = Human → `tabs.nonEmpty || 在宽限期内`（即现有规则）；
  3. 当前在世界中 = `world.selfStatus(account).isDefined`；
  4. 期望在、实际不在 → `world.enter(account)`，并向该账号**全部**标签页发 `Status(self)`；期望不在、实际在 → `world.leave(account)`；
  5. 标签页角色按托管重新分配（`TabSessions.assignRoles`），有变化的标签页收到 `RoleChanged`（与 `GateChanged` 同批发送，沿用 `notifyGate(…, changes)`）。
- **调用 `reconcile` 的时机**：`connect`、`disconnect`、`setDelegation`、`agentSeen`（只在闸门结果或在世界中的状态需要改变时取锁，见 §4.3）、sweep 中的 Agent 超时与宽限期满（`expireIfDue` 改为调用 `reconcile`；Human 下行为与原实现相同）。
- **`connect` 的变化**：托管 = Agent 时**不再无条件 `world.enter`**；新标签页角色为 `Monitor`；`Welcome(Monitor, info, gate)` 之后，只有角色在世界中才发 `Status`。托管 = Human 时与原实现逐字节相同（先进入世界，`Welcome` 后紧跟 `Status`）。
- **`agentSeen` 进入世界**：Agent 请求使闸门从关闭变为打开时，`Gateway.agentSeen` 在**返回之前**完成 `reconcile`（角色已在世界中）。因此闸门放行的 Agent 请求（如 `chat/send` 的扣费、`world/teleport`）总能找到在线角色。这是热路径上唯一可能访问数据库的情形（`enter` 的 `loadOrCreate`），只在"关闭 → 打开"的那一次请求上发生。
- **人类在 Monitor 下的移动**：`ClientFrame.Step` 与 `TakeOver` 在 `Monitor` 标签页上忽略（现有逻辑已只接受 Pilot 的 `Step`、只有 `Occupied` 能 `TakeOver`，保持即可）。HTTP `world/teleport`：`actor.via` 与当前托管不一致时拒绝——人类在托管 = Agent 时 → 403 `Forbidden("delegatedToAgent")`；Agent 在托管 = Human 时（只可能出现在"通过闸门后、执行前人类恰好接管"的竞态中）→ 423 `Paused([HumanControl])`。检查在 `WorldApi.teleport` 的账号锁内进行。
- **人类在 Monitor 下的社交与聊天**：不受本工单影响（README §2.2："可以在侧栏聊天"；标签按凭证为"人类"）。扣费仍由角色承担（026 的规则：须在世界中，见 §9 第 1 条）。
- **锁顺序**沿用 019：网关账号锁 → world 账号锁；world 从不回调网关。`reconcile` 中的 `enter` / `leave` / `selfStatus` 都是 world 调用，在网关锁内顺序执行。
- **没有幽灵角色**：服务重启后在线映射为空；托管 = Agent 且没有世界页的账号闸门含 `NoWorldPage`，不会进入世界；有世界页时由 `connect` / `agentSeen` 触发对齐。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/objects/AgentState.scala`（新建，§2 的类型与 `settle`）
- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（`OnlineAvatar.agent`；`enter` / `leave` / `snapshotAll` / `setDelegation` / `teleport` / `status` 的扩展；`trait` **不追加方法**；`m0Placeholder` 不变）
- `backend/src/main/scala/ahc/services/world/tables/WorldTables.scala`（`loadOrCreate` 追加读出 `hp`；追加写 `hp` 的语句）
- `backend/src/main/scala/ahc/services/realtime/objects/TabSessions.scala`（`connect` 追加 `delegation` 参数；新增 `assignRoles`；其余函数不变）
- `backend/src/main/scala/ahc/services/realtime/api/Gateway.scala`（`reconcile`；`connect` / `disconnect` / `expireIfDue` / `agentSeen` / `setDelegation` / sweep 的接入；`trait` 与 `Gateway.live` 签名不变）
- 测试：`backend/src/test/scala/ahc/services/realtime/AgentAvatarSpec.scala`（新建）；`backend/src/test/scala/ahc/services/world/objects/AgentStateSpec.scala`（新建）；`TabSessionsSpec.scala`（`connect` 调用处补 `ActorKind.Human` 与 `assignRoles` 用例）；`GatewaySpec.scala`、`GateSpec.scala`（032）、`WorldSpec.scala` 只改装配与替身补全，**不改已有用例的断言**
- `collab/reports/033_rK.md`、`collab/reports/attachments/033/**`

不得修改：`AvatarState.scala`、`Avatar.scala`（`Controller`、`AvatarView`、`SelfStatus`）、`Presence.scala`、`Frames.scala`、`WorldEvent.scala`、`Auth.scala`、任何 `*Routes.scala`（包括 `world/teleport` 的描述——描述审校在 037）、`V1__init.sql` / `V2`（不加迁移）、`contract/**`、`frontend/**`。

## 4. 冻结的类型与签名

### 4.1 world

```scala
package ahc.services.world.objects
final case class AgentState(hp: Hp, hpAt: Timestamp) // 内部类型；034 追加字段
object AgentState:
  def settle(s: AgentState, now: Timestamp, rules: GameRules): AgentState // [FROZEN]

// WorldApi 的 trait 不变（032 之后的形状）。行为变化见 §2。
```

`settle` 的精确定义：`elapsed = max(0, now − hpAt)`；`gained = floor(elapsed_ms × hpRegenPerMin / 60000)`；若 `hp ≥ hpMax` → `AgentState(hpMax, now)`；否则 `hp' = min(hpMax, hp + gained)`，`hpAt' = (hp' == hpMax) ? now : hpAt + gained × 60000 / hpRegenPerMin 毫秒`。

### 4.2 realtime

```scala
package ahc.services.realtime.objects
object TabSessions: // [FROZEN] 签名变更：connect；新增 assignRoles
  /** 托管 = Agent → 新标签页为 Monitor；Human → 原规则（空则 Pilot，否则 Occupied）。 */
  def connect(s: AccountTabs, id: ConnectionId, delegation: ActorKind): (AccountTabs, TabRole)
  /** 托管 = Agent → 全部 Monitor；Human → 按打开顺序第一个 Pilot、其余 Occupied。返回角色有变化的标签页。 */
  def assignRoles(s: AccountTabs, delegation: ActorKind): (AccountTabs, List[(ConnectionId, TabRole)])
  // disconnect / takeOver / graceExpired / presence 不变（Monitor 不是 Pilot，disconnect 的接任与 takeOver 自然不作用于 Monitor）
```

### 4.3 网关内部约定（不在 trait 上）

- `reconcile` 只在网关账号锁内调用；`agentSeen` 先无锁读取"最近推送的阻断原因"与 `world.selfStatus`，只有闸门结果变化、或闸门打开但角色不在世界中时才取锁并 `reconcile`（锁内重新计算，避免与切换竞态）。回执说明实现。
- `Status` 的发送：`reconcile` 进入世界后向全部标签页发一次；`connect` 时角色在世界中则发一次。Agent 角色因 `teleport` 等 HTTP 操作改变状态时**不**推 `Status`（035 做）；Monitor 标签页通过 10 Hz `Roster` 看到位置变化。

## 5. 行为规格（`AgentAvatarSpec`：真实数据库 + `WorldApi.live` + `Gateway.live(world, timing, clock)` + 真实 `ApiRouter.httpApp`，可控时钟；Agent 凭证用 031 的配对取得；标签页用网关 `session` 直接驱动并回 Pong；`AgentStateSpec` 为纯函数）

| # | 场景 | 期望 |
|---|---|---|
| L1 | `AgentState.settle`：hp 40、+100 秒、6/分钟；hp 95、+10 分钟；hp 100、+1 小时；hp 40、+5 秒；`now < hpAt` | 50 且 `hpAt` 前进 100 秒；100 且 `hpAt = now`；100 且 `hpAt = now`；40 且 `hpAt` 不变；原样返回 |
| L2 | `TabSessions.connect` / `assignRoles`（`TabSessionsSpec`） | 托管 Agent：任何新标签页 `Monitor`；`assignRoles(_, Agent)` 把 Pilot / Occupied 全改为 Monitor 并只返回变化项；`assignRoles(_, Human)` 把第一个改为 Pilot、其余 Occupied；对已符合的状态返回空变化列表；托管 Human 的 `connect` 与原实现结果相同 |
| L3 | **进入**：人类 H 开一个世界页（Pilot，人类角色在世界中）→ 切为 Agent → Agent 调 `agent/gate` 后调 `profile/directory` | 切换时页面收到 `RoleChanged(Monitor)` 与 `GateChanged([AgentOffline])`（同批）；此时角色**离开**世界（`world.avatars` 不含 H）；Agent 请求后页面收到 `GateChanged([])` 与 `Status`，`Status.self.avatar.controller = Agent(100)`；另一个账号的世界页 `Roster` 中 H 的 `controller` JSON 为 `{"kind":"Agent","hp":100}` |
| L4 | **Agent 超时离开**：L3 之后 Agent 停止请求 | 满 60 秒后的 sweep：页面收到恰好一次 `GateChanged([AgentOffline])`；H 离开世界（观察者的 `Roster` 不再含 H，收到 `Gone(H)`）；库中位置、MP、HP 已保存 |
| L5 | **重新进入**：L4 之后 Agent 一次请求 | 200；返回前角色已在世界中（同一请求若是 `world/teleport` 则成功）；位置为 L4 保存的位置；页面收到 `GateChanged([])` 与 `Status` |
| L6 | **HP 的载入与持久化**：测试把库中 `hp` 设为 40、`vitals_at` 设为 now − 100 秒，然后让 Agent 角色进入；+1 分钟后离开；再进入 | 进入时 `Agent(50)`；离开后库中 `hp = 56`；再次进入按库中值与 `vitals_at` 继续恢复 |
| L7 | **人类接管**：L3 的状态下人类开第二个标签页（Monitor）→ 切回 Human | 第一页 `RoleChanged(Pilot)`、第二页 `RoleChanged(Occupied)`，两页都收到 `GateChanged([HumanControl])`；角色**仍在世界中**（有世界页），`controller = Human`；第一页 `Step` 被接受；Agent 请求 → 423 `Paused([HumanControl])`；库中 `hp` 已写回 |
| L8 | **Monitor 不能移动**：托管 Agent、闸门打开、两页 Monitor | 两页发 `Step` → 无 `Status` / `Correction`，位置不变；发 `TakeOver` → 无 `RoleChanged`；人类 Cookie `POST world/teleport` → 403 `Forbidden("delegatedToAgent")`，MP 与位置不变；Agent 凭证 `world/teleport` → 200 |
| L9 | **托管 Agent 下打开页面但 Agent 离线** | `Welcome(Monitor, _, gate)`，`gate.blockers = [AgentOffline]`；**不发 `Status`**；角色不在世界中；Agent 随后请求 → 进入世界，页面收到 `Status` |
| L10 | **P2（关闭最后一页）**：托管 Agent、闸门打开，关闭唯一页面 | +89 秒角色仍在世界中、Agent 请求 200；+90 秒的 sweep 后角色离开世界；Agent 请求 → 423 `Paused([NoWorldPage])` 且角色仍不在世界中 |
| L11 | **P3（宽限期内重开）**：关闭后 +30 秒重开 | 新页 `Welcome(Monitor, _, blockers = [])` 后紧跟 `Status`；角色全程未离开世界（没有 `Gone`） |
| L12 | **重启**：托管 Agent、闸门打开时用同一数据库新建 `WorldApi.live` 与 `Gateway` | 新实例中 H 不在世界中（没有页面）；人类开页面 → `Welcome(Monitor, _, [AgentOffline])`、不进入世界；Agent 请求 → 进入，HP 为库中值的恢复结果 |
| L13 | **托管切换与 Agent 请求的竞态**：闸门打开时，20 个并发 Agent `world/teleport`（不同目标）与一次 Agent → Human 切换交错 | 无死锁（5 秒内完成）；每个响应要么 200（发生在切换之前）要么 423 `Paused([HumanControl])`；切换之后没有任何 Agent `teleport` 改变位置；最终 `controller = Human`，库中 `hp` 已写回 |
| L14 | **闸门抖动**：用可控时钟与并发请求交替制造 50 次"打开 / 关闭"（Agent 请求、时钟越过 60 秒后 sweep、托管来回切换） | 无死锁；结束时"角色在世界中"与最终闸门 / 托管一致；`avatars` 表仍只 1 行、位置为最后一次在世界中的位置；在线映射中该账号最多 1 项 |
| L15 | **托管 Human 回归** | `GatewaySpec`、`WorldSpec`、`GateSpec` 既有用例全部照常通过（只改装配）；托管 Human 时 `connect` 先进入世界、`Welcome(Pilot)` 后紧跟 `Status`，与 M3 相同 |
| L16 | **人类在 Monitor 下聊天**：托管 Agent、闸门打开，人类 Cookie 在已有私聊中 `chat/send` | 200，消息 `author.via = Human`；角色 MP 减 1（026 的扣费落在同一角色上） |

## 6. 禁止事项

- 不改 `AvatarState`、`Controller`、`AvatarView`、`SelfStatus`、`Presence`、帧契约、HTTP 契约与任何端点描述；不加迁移。
- 不实现 `move-to`、路径推进、遭遇、EventBus、`ControlChanged` 的发布、HTTP 操作后推 `Status`、observe、限流、前端。
- 不在 `Ref.modify` 的函数里访问数据库（019 的规则）；不反转锁顺序。
- 不让托管 = Human 时的任何可观察行为发生变化（L15）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.realtime.* ahc.services.world.*"` | 全部通过，覆盖 L1–L16；`GatewaySpec`、`GateSpec`、`TabSessionsSpec`、`WorldSpec` 既有用例照常通过 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"`；`sbt "testOnly ahc.ContractSchemaSpec"` | `openapi.json` 与 `ws-frames.schema.json` 与 032 的 T **逐字节相同**；Spec 通过 | 两个文件的 SHA-256 对照 |
| A4 | `cd frontend; npm ci; npm run gen:api`；`npm run typecheck`；`npm test` | 0；生成物与 032 的 T 相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端。人类 H 注册并配对取得 Agent 凭证 T；观察者 O 注册。用轻量同源页面为 H 开两个 `/ws`（H1、H2），为 O 开一个，记录全部帧（带时间戳）。按顺序：① H 切为 Agent（H1、H2 收到 `RoleChanged(Monitor)` 与 `GateChanged([AgentOffline])`；O 收到 `Gone(H)`）；② T 调 `agent/gate`（H1、H2 收到 `GateChanged([])` 与 `Status`，`controller` 为 `Agent`；O 的 `Roster` 中 H 为 `Agent`）；③ T `world/teleport` 到 O 附近（200）；④ H 的 Cookie `world/teleport`（403 `delegatedToAgent`）；⑤ 停止 T ≥ 65 秒（H1、H2 收到 `GateChanged([AgentOffline])`，O 收到 `Gone(H)`）；⑥ T 调 `chat/inbox`（200，H 回到③的位置）；⑦ H 切回 Human（H1 `RoleChanged(Pilot)`、H2 `RoleChanged(Occupied)`，`GateChanged([HumanControl])`；O 的 `Roster` 中 H 为 `Human`）；⑧ T 调 `chat/inbox`（423 `HumanControl`） | 每步状态码、响应体与帧符合 §2、§5；附件中 Cookie 与凭证打码 | `rK-curl.txt`、`rK-ws-frames.txt` |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- `reconcile` 的位置、调用点清单与锁的取法；`agentSeen` 的无锁快速路径与取锁条件。
- HP 写回的事务位置（`leave`、`snapshotAll`、`setDelegation`）。
- L13 / L14 的并发方式与结果。
- 既有用例中受影响、只改装配的清单（L15）。

## 9. 已裁定事项

1. **托管给 Agent 且 Agent 不在世界中时，人类在侧栏发消息 → `Conflict("notInWorld")`**：保留 026 的规则（发消息须在世界中）。040 的界面在这种状态下显示原因（"角色由 Agent 托管且不在世界中；切回人类即可发言"），不另开后门。
2. **人类在托管给 Agent 时穿越 → 403 `Forbidden("delegatedToAgent")`**：同意（这是权限问题，不是闸门暂停）。
3. **HP 离线期间也按 `vitals_at` 恢复**（与 MP 相同）：同意，不加迁移。
## 10. 澄清（v1.1，2026-11-30，D-025）

- 032 的 `GateSpec` G3 中"托管给 Agent 后第二页 `Welcome.role = Occupied`"这一处断言，按本工单 §4.2 改为 `Monitor`；只改这一处，回执贴出 diff。其他已有断言仍不得改。
