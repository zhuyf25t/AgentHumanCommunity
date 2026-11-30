# 019 · 并发加固：世界与网关改为按账号加锁，数据库写不阻塞其他玩家

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M2 |
| 层-模块 | be-concurrency |
| 依赖 | M1 已发布（`m1` = `1031044`）：009 的 `WorldApi.live`、010 的 `Gateway.live`（评审 009_r1 §2、010_r1 §2 记录的全局锁问题） |
| 版本 | v1（2026-11-30） |

## 1. 目标

多名玩家同时在线时，一个玩家的慢操作（进入 / 离开世界时的数据库读写、定时快照）不会让其他玩家的 `Step`、`TakeOver`、`Roster` 等待。同一账号的操作仍然严格串行，M1 的全部行为与测试保持不变。

## 2. 现状与已定规则

- 现状：`WorldApi.live` 用一把全局 `Mutex`，并在持锁时执行 `enter`（读 / 建 `avatars` 行）、`leave`（写快照）与 `snapshotAll`（写全部行）；`Gateway.Live` 用另一把全局 `Mutex`，所有连接的入站帧、Roster、宽限扫描都经过它，并在持锁时调用 `world.enter` / `world.step`。
- **规则**：
  1. **按账号加锁**：两个对象各自维护"账号 → 锁"的映射（例如 `cats.effect.std.MapRef` 或 `Ref[Map[AccountId, Mutex]]` 按需创建）。同一账号的 `enter` / `leave` / `step` / `teleport` / `selfStatus`（世界），以及 `connect` / `disconnect` / `TakeOver` / 宽限到期离开（网关）在该账号的锁内串行；不同账号互不等待。
  2. **数据库写不持有任何别人的锁**：`enter` / `leave` 可以在**本账号**锁内访问数据库；`snapshotAll` **不持有任何账号锁**写库——先用 `Ref` 原子地取得结算后的快照列表，再写库。
  3. **保持 M1 的不变式**：同一账号"宽限到期离开"不得晚于"重连进入"完成（010 的 `connect` 先处理已过期宽限）；`leave` 先写库成功再从内存移除；`Ref.modify` 中不做 IO。
  4. **Roster 与扫描**：周期任务读取 `Ref` 快照，不持有全局锁；对每个连接发送仍通过其有界队列。宽限到期的离开逐账号在该账号锁内执行。
  5. 锁映射中账号离开世界且无连接后可以移除其锁（避免无界增长）；移除不得与正在等待该锁的操作竞争（实现方式自定，回执中说明）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`
- `backend/src/main/scala/ahc/services/realtime/api/Gateway.scala`
- `backend/src/main/scala/ahc/shared/KeyedLocks.scala`（可选新建：两处共用的按键加锁小工具；若新建，必须带单元测试）
- `backend/src/test/scala/ahc/shared/KeyedLocksSpec.scala`（若新建上一项则必需）
- `backend/src/test/scala/ahc/services/world/WorldSpec.scala`、`backend/src/test/scala/ahc/services/realtime/GatewaySpec.scala`（追加 §5 的用例；已有用例不得删改其断言）
- `collab/reports/019_rK.md`、`collab/reports/attachments/019/**`

不得修改：任何 `[FROZEN]` 签名（`WorldApi` trait、`WorldApi.live`、`Gateway` trait、`Gateway.live`、`GatewayTiming`）、`objects/**`、路由、契约、前端。不新增依赖。

## 4. 冻结的定义

无新增公开签名。若新建 `KeyedLocks`，其形状由你决定，但只能被 `WorldApi` 与 `Gateway` 使用，并写明在回执中。

## 5. 行为规格（新增测试）

| # | 场景 | 期望 |
|---|---|---|
| C1 | **数据库慢不连累他人（世界）**：账号 A、B 在世界中；测试在另一条数据库连接里对 A 的 `avatars` 行加行锁（`SELECT … FOR UPDATE` 并保持事务不提交），然后调用 `world.leave(A)`（会阻塞在写库上） | 阻塞期间，B 的 10 次合法 `step` 全部在 500 ms 内完成；`snapshotAll` 不会因 A 而永久阻塞其他账号的 `step`（释放行锁后 A 的 `leave` 完成且只写一次） |
| C2 | **同账号仍串行**：对 A 并发执行 `enter`、20 次 `step`、`teleport`、`leave` | 无异常；最终要么 A 不在世界中且 `avatars` 行与离开时的状态一致，要么在世界中且状态与某个合法顺序一致；MP 从不为负 |
| C3 | **网关：一个账号的进入慢不连累他人**：用测试替身 `WorldApi` 让 A 的 `enter` 挂在一个 `Deferred` 上 | 挂起期间 B 能完成连接（收到 `Welcome`、`Status`）并处理 10 个 `Step`（收到 `Status` / `Correction`）；`Roster` 仍按周期发给 B |
| C4 | **网关：宽限到期与重连竞争**：A 宽限期恰好到期的同时 A 重新连接（重复 50 次，时钟可控） | 每次结束时 A 都在世界中，且 `world.leave` 不会在 `world.enter` 之后才完成 |
| C5 | **规模**：50 个账号并发连接，各发 20 个合法 `Step`，同时周期 `snapshotAll` | 5 秒内全部完成，无死锁、无异常；每个账号的最终位置等于其最后一个被接受的 `Step` |
| C6 | 锁映射在 50 个账号全部离开并过了宽限后 | 映射中的条目数回到 0（或回执中说明的有界值） |

## 6. 禁止事项

- 不改变任何对外行为与帧序列；不改 `objects/` 中的纯函数。
- 不用"更大的锁"或单线程执行器来"解决"并发；不在 `Ref.modify` 中做 IO。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.world.* ahc.services.realtime.* ahc.shared.*"` | 全部通过（含 M1 的 W1–W13、G1–G11 与新增 C1–C6） | 用例名列表与耗时 |
| A3 | A2 连续再运行 4 次 | 5 次全部通过（并发测试不得偶发失败） | 每次的摘要 |
| A4 | 空库启动真实后端与 `npm run dev`；`npx playwright test --workers=2 e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts` | 全部通过 | 测试输出 |
| A5 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A6 | A5 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 画出（文字即可）两处的加锁层次：哪些操作持有哪个账号的锁、在锁内做了哪些 IO；说明为什么不会死锁（例如网关的账号锁 → 世界的同一账号锁，永远不反向、不跨账号）。
