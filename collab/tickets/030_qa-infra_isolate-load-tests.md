# 030 · 负载用例与其他数据库套件隔离（测试基础设施）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M3 |
| 层-模块 | qa-infra |
| 依赖 | 019 ✔（`WorldSpec.C5` 等负载用例）；010 ✔（`GatewaySpec`）；[D-018](../shared/decisions.md)、[D-019](../shared/decisions.md) |
| 版本 | v1（2026-11-30） |

## 1. 目标

带墙钟门槛的负载用例（例如 `WorldSpec.C5`："50 个账号在 5 秒内完成 1000 步有效移动"）在全量 `sbt test` 中与其他使用数据库的套件**并行**运行，争用 CPU 与连接，在 024 r2 与 026 r1 中两次只因超时失败；单独运行时都通过。本工单让这些用例**单独、串行**地运行，门槛数值一律不变，从而去掉验收中的环境性抖动。不改任何产品代码。

## 2. 规则

- **负载用例**的定义：以墙钟时间作为**通过条件**的用例（`.timeout(...)` 或计时断言本身就是被测性质，而不是防止挂死的保护）。至少包括：`WorldSpec` 的 `C1`（500 ms 内 10 步）与 `C5`（5 秒内 1000 步）、`GatewaySpec` 的 `C5/C6`（5 秒内 50 名 Pilot 各 20 步）。Codex 逐一检查其余 Spec，凡符合定义的一并标记，在回执中列出完整清单与每条的判断理由；只用作挂死保护的 `timeout` 不算。
- 用 munit 的标签：新建 `backend/src/test/scala/ahc/LoadTag.scala`，`val Load = new munit.Tag("Load")`；负载用例改为 `test("…".tag(Load))`，**用例名、内容与门槛都不变**。
- `build.sbt`：
  - 默认 `Test / testOptions` 追加 `Tests.Argument(TestFrameworks.MUnit, "--exclude-tags=Load")`，`sbt test` 不再运行负载用例。
  - 新增命令别名 `loadTest`：只运行带 `Load` 标签的用例（`--include-tags=Load`），且这一步 `Test / parallelExecution := false`（套件之间串行）。实现方式由 Codex 选择（`addCommandAlias` + `set` 或独立配置），回执说明。
  - 不改依赖、版本、`scalacOptions`。
- `scripts/verify.ps1`：第一步 `sbt test` 之后新增一步 `sbt loadTest`；步骤编号与汇总表相应顺延，其余各步不变。
- 若 munit 1.0.3 的标签参数与上面写法不同，用其等价写法，回执列出。

## 3. 允许修改的文件（白名单）

- `backend/build.sbt`（只改测试相关设置与命令别名）
- `backend/src/test/scala/ahc/LoadTag.scala`（新建）
- 含负载用例的 Spec（只给符合定义的用例加 `.tag(Load)` 与必要的 `import`）
- `scripts/verify.ps1`
- `collab/reports/030_rK.md`、`collab/reports/attachments/030/**`

不得修改：任何 `src/main/**`、前端、契约、门槛数值、用例名、其他用例的内容。

## 4. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。本工单之后，D-018 的"负载用例超时复跑"条款只适用于 `sbt loadTest` 这一步。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt test` | 0；输出中不出现带 `Load` 标签的用例；总数 = 原总数 − 负载用例数 | 用例统计 |
| A3 | `sbt loadTest` 连续 3 次 | 每次 0；只运行负载用例；记录每条用例的耗时 | 三次输出与耗时表 |
| A4 | 并行性证明：在 A3 的输出中给出各负载套件的开始 / 结束时间，证明套件之间没有重叠 | 无重叠 | 时间线 |
| A5 | `powershell -NoProfile -File scripts/verify.ps1` 连续 2 次 | 每次 0；汇总表含新的 `sbt loadTest` 步 | 两份汇总表 |
| A6 | A5 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 5. 回执要求

- 负载用例完整清单与判断理由；`loadTest` 的实现方式；A3 的耗时表（含与 5 秒等门槛的余量）。
