# 045 · 031 之后新增的墙钟断言用例归入 `Load`（测试基础设施）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | qa-infra |
| 依赖 | 030 ✔（`Load` 标签与 `sbt loadTest`）；[D-034](../shared/decisions.md) |
| 版本 | v1（2026-12-01）。**042 DONE 之后领取**；043 之前必须 DONE |

## 1. 目标

030 规定"以墙钟时间为通过条件的用例"打 `Load` 标签、在 `sbt loadTest` 中单独串行运行。031 之后新增的 Spec 没有按这一定义复查，`EventBusSpec.E2`（最慢一次发布 < 50 ms）因此留在普通测试中，在 042 的全量运行里以 54.5 ms 失败。本工单复查并归类，**门槛、用例名与用例内容一律不变**。

## 2. 规则

- 按 030 的定义（墙钟时间是**被测性质本身**，而不是防止挂死的 `timeout` 保护）逐一检查 031 之后新增或修改的全部 Spec：至少 `EventBusSpec`、`RelaySpec`、`GateSpec`、`AgentAvatarSpec`、`MoveToSpec`、`PathFinderSpec`、`AgentSpec`、`ViewRenderSpec`、`PairingSpec`、`RateLimiterSpec`、`ContractToolsSpec`。
- 符合定义的用例改为 `test("…".tag(Load))`（必要时加 `import ahc.Load`）；其余不动。`EventBusSpec.E2` 必须归入 `Load`。
- 若某个用例把"功能断言"和"墙钟门槛"混在一起，**不拆分**，整个用例归入 `Load`，在回执中说明。

## 3. 允许修改的文件（白名单）

- 上列 Spec 中需要加标签的文件（只加 `.tag(Load)` 与 `import ahc.Load`）
- `collab/reports/045_rK.md`、`collab/reports/attachments/045/**`

不得修改：任何 `src/main/**`、`build.sbt`、`scripts/**`、前端、契约、门槛数值、用例名与其他用例内容。

## 4. 验收

全部在受测提交 T 的干净工作区与新建空库上运行。**本工单不适用 `loadTest` 的复跑条款**。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `git diff <领取提交> T` | 只有 `.tag(Load)` 与 `import ahc.Load`；回执列出每个被检查用例的判断（归入 / 不归入及理由） | diff 全文与分类表 |
| A3 | `sbt test` | 0；不含任何 `Load` 用例；总数 = 原总数 − 新归入数 | 用例统计 |
| A4 | `sbt loadTest` 连续 3 次（每次新起 sbt） | 每次 0；记录每个负载用例的耗时 | 三次输出 |
| A5 | `powershell -NoProfile -File scripts/verify.ps1` 连续 2 次（新空库） | 每次八步全 0 | 两份汇总表 |
| A6 | `git --no-optional-locks status --porcelain` | 空 | 输出 |
## 5. 澄清（v1.1，2026-12-01，D-036）

- 只给 `EventBusSpec.E2` 与 `RelaySpec.E12` 加 `.tag(Load)`；G16 / L13 / M19 属于死锁保护，不归入，包装函数不改。
