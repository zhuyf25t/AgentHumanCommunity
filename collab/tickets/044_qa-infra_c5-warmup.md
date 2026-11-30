# 044 · `WorldSpec.C5` 计时段之前加入不计时的预热（测试基础设施）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | qa-infra |
| 依赖 | 030 ✔（`Load` 标签与 `sbt loadTest`）；019 ✔（`WorldSpec.C5`）；[D-023](../shared/decisions.md) |
| 版本 | v1（2026-11-30）。**优先于 032 领取**（032 也改 `WorldSpec` 的装配处） |

## 1. 目标

`WorldSpec.C5`（"50 个真实账号在 5 秒内完成 1000 步有效移动，同时跑 PostgreSQL 快照"）在 030 之后的 `sbt loadTest` 中已有 3 次首跑超时（5.10–5.15 秒），都发生在 `verify.ps1` 紧跟全量测试新起的 sbt JVM 里，复跑都通过；030 的诊断测得计时段本身约 3.5 秒。判断为冷启动（JIT、连接池、数据库缓存）吃掉余量。本工单在计时段之前加一段**不计时的预热**，让计时段测的是稳态吞吐。**门槛、用例名、计时段内的工作量与断言都不变。**

## 2. 规则

- 预热在 C5 的计时段（`workload.timeout(5.seconds)` 所包围的部分）**之前**执行，走与计时段相同的代码路径：真实账号 `enter` → 并发 `step` → 期间运行 `snapshotAll`。
- 预热使用**另一批账号**（建议 10 个，各至少 20 步有效移动，合计 ≥ 200 步），结束后让它们 `leave`，不与计时段的 50 个账号共享状态；计时段账号的准备方式不变。
- 预热有自己的挂死保护（例如 30 秒 `timeout`），但它的耗时**不计入**通过条件。
- 用例在输出中打印一行 `C5 timed=<毫秒> warmup=<毫秒>`（`println` 或测试日志），便于回执与以后的余量跟踪。
- 不改其他负载用例（`WorldSpec.C1`、`GatewaySpec.C5/C6`），不改 `build.sbt`、`verify.ps1`。

## 3. 允许修改的文件（白名单）

- `backend/src/test/scala/ahc/services/world/WorldSpec.scala`（只改 C5 的用例体；必要的私有辅助函数可加在同一文件）
- `collab/reports/044_rK.md`、`collab/reports/attachments/044/**`

不得修改：任何 `src/main/**`、其他测试、`build.sbt`、`scripts/**`、前端、契约。

## 4. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。**本工单不适用 `loadTest` 的复跑条款**：A3、A4 中任何一次超时即 `BLOCKED`，附现场。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `git diff <领取提交> T -- backend/src/test/scala/ahc/services/world/WorldSpec.scala` | 只改 C5 的用例体（与辅助函数）；用例名、`.tag(Load)`、`5.seconds`、`1000` 等门槛常量不变 | diff 全文 |
| A3 | `sbt loadTest` 连续 5 次（每次新起 sbt） | 每次 0；记录每次的 `C5 timed` 与 `warmup` | 五次输出与耗时表 |
| A4 | `powershell -NoProfile -File scripts/verify.ps1` 连续 3 次（每次新空库） | 每次 0，`loadTest` 一步首跑即过；记录每次的 `C5 timed` | 三份汇总表 |
| A5 | A4 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 5. 回执要求

- 预热的实现方式与账号数 / 步数；A3、A4 中 `C5 timed` 的最小 / 最大 / 平均值，与 5 秒门槛的余量。
