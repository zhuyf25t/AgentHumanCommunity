# 046 · 人类请求的突发容量由 20 提高到 40（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-infra |
| 依赖 | 042 ✔（`RateLimiter`、`RateLimits.default`）；041 ✔（页面速率实测）；[D-037](../shared/decisions.md) |
| 版本 | v1（2026-12-01）。043 之前必须 DONE |

## 1. 目标

041 的实测显示：三人同圈的 `m3-acceptance` 场景中，页面**自身**在 1 秒窗口内最多发 16 个人类认证请求，令牌桶最低只剩 0.68 个。为 043（三位人类 + Agent 同圈）和日常使用留出余量，把人类桶的**突发容量**由 20 改为 40；**平均速率**（5 次/秒）、Agent 桶（1 次/秒、突发 5）与未登录 IP 桶（每分钟 10）都不变。不改任何前端或契约。

## 2. 规则

- `RateLimits.default.human = Bucket(5.0, 40)`（显式修改这一冻结数值）。
- 依赖"人类突发 = 20"的已有测试只改期望数值（例如 20 → 40、受限数相应变化），不改其他断言。
- `tools.json` 顶层说明若写有人类突发数值，同步改为 40（重新导出）；若只写 Agent 数值则不变。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/infrastructure/RateLimiter.scala`（只改 `RateLimits.default` 的人类突发）
- `backend/src/test/scala/ahc/infrastructure/RateLimiterSpec.scala`、`RateLimitHttpSpec.scala`（只改与人类突发相关的期望数值）
- `agent-skill/tools.json`、`backend/src/main/scala/ahc/infrastructure/ToolManifest.scala`（仅当顶层说明含人类突发数值时）
- `collab/shared/runbook.md`（若记录了人类突发数值）
- `collab/reports/046_rK.md`、`collab/reports/attachments/046/**`

## 4. 验收

全部在受测提交 T 的干净工作区与新建空库上运行；`loadTest` 与构建 `ERR_DLOPEN` 的单步复跑条款照常适用。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.infrastructure.* ahc.ContractToolsSpec"` | 全部通过；列出改动的期望数值 | 用例名与 diff |
| A3 | 真实后端，人类 Cookie 用屏障同时发 50 个 `GET identity/me` | 恰好 40 × 200、10 × 429（带 `retryAfterMs`）；Agent 10 个并发仍为 5 × 200 + 5 × 429 | curl 记录 |
| A4 | `powershell -NoProfile -File scripts/verify.ps1` | 八步全 0 | 汇总表 |
| A5 | `git --no-optional-locks status --porcelain` | 空 | 输出 |
