# 015 · M0 里程碑验收：在候选提交 M 上跑通 M0 全部检查

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M0 |
| 层-模块 | qa-m0 |
| 依赖 | 000、003（DONE）；001、002（必须 DONE）；**看板"M0 骨架"一节写明的候选提交 M**（Claude 在 001、002 DONE 后填写；未填写前不可领取） |
| 版本 | v1（2026-11-29） |

## 1. 目标

证明候选提交 M 是一个完整、可重复构建、通过全部 M0 检查的骨架。本工单通过且 Claude 验收后，Claude 把 `main` 快进到 M 并打标签 `m0`（PROTOCOL §12）。**本工单不修改任何实现文件。**

## 2. 背景

- README §16 M0 行的验收标志；PROTOCOL §11（受测提交）、§12（里程碑发布）。
- 受测提交 T **就是 M**：所有检查在 M 的一个独立、干净的工作区里运行，不受 `work` 上之后的提交（例如 M1 工单）影响。

## 3. 允许修改的文件（白名单）

- `collab/reports/015_rK.md`、`collab/reports/attachments/015/**`
- `collab/shared/runbook.md`（若需补充本机运行方式）

不修改任何其他文件。检查过程中被覆盖的已提交文件（例如 000 的截图）必须还原。

## 4. 冻结的定义

无新类型。候选提交 M 的完整 SHA 以看板为准。

## 5. 步骤

1. `git fetch origin`；`git worktree add <本地临时目录，放在 .scratch/ 下> <M>`（分离头指针）。以下所有命令都在这个工作区里运行。
2. 准备空数据库：按 runbook 启动 PostgreSQL 16，**新建一个空库**（例如 `ahc_m0`），用 `AHC_DB_URL` 指向它；不要复用跑过其他工单的库。
3. 跑 §7 的全部验收。
4. 结束后：删除临时工作区（`git worktree remove`），在回执中贴出 M 上的 `git rev-parse HEAD` 与干净的 `status`。

## 6. 禁止事项

- 不在 M 的工作区里修改任何已提交文件；不提交任何东西到这个工作区。
- 不修复发现的问题：任何失败都记在回执中，执行状态写 `BLOCKED`，由 Claude 决定开哪张工单。

## 7. 验收

所有命令都在 M 的独立工作区中运行。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `git rev-parse HEAD`；`git --no-optional-locks status --porcelain` | 等于 M；空 | 输出 |
| A2 | `cd frontend; npm ci` | 退出码 0 | 输出摘要 |
| A3 | `powershell -NoProfile -File scripts/verify.ps1`（Postgres 已启动，指向空库） | 退出码 0；六步全部成功；后端测试含 000 的三个 Spec、001 的 `MigrationSpec`、002 的 `FramesSpec` 全部通过；前端测试含 `contract.test.ts`、`wsFrames.test.ts` 全部通过 | 汇总表；测试数量 |
| A4 | A3 之后 `git --no-optional-locks status --porcelain` | 空：导出的 `contract/openapi.json`、`contract/ws-frames.schema.json` 与生成的 `frontend/src/generated/**` 与 M 中已提交的版本逐字节相同 | 输出 |
| A5 | `node --test scripts/map/`；`node scripts/map/check-map.mjs`；`node scripts/map/osm-to-tmj.mjs` 后检查 `git status` | 全部退出码 0；连通率 ≥ 80%；重新生成的三个地图产物与 M 中的逐字节相同（status 为空） | 输出；`r1-check-map.txt` |
| A6 | 在空库上 `cd backend; sbt run`；`curl -i http://127.0.0.1:8080/api/v1/world/info`、`/api/v1/identity/me`；再 `npm run dev` 后经 `http://localhost:5173` 代理各请求一次 | 日志显示 Flyway 应用 V1；200 + WorldInfo；401 + `{"kind":"Unauthenticated"}`；代理结果相同 | 状态行与响应体；Flyway 日志节选 |
| A7 | 两个服务运行中，`npx playwright test e2e/m0-world.spec.ts`（Chromium，无头，1440×900） | 1 passed | 测试输出 |
| A8 | A7 会覆盖 `collab/reports/attachments/000/` 的两张截图：先复制到本工单附件目录 `rK-m0-world-idle.png`、`rK-m0-bigmap-open.png`，再在 M 的工作区中 `git restore collab/reports/attachments/000` | 工作区 `status` 为空 | 输出 |
| A9 | `cd backend; sbt "runMain ahc.ContractExport ../contract"` 后 `git status` | 空（契约导出确定） | 输出 |

## 8. 回执要求

- 受测提交 T = M（完整 SHA）；写明工作区路径（相对 `.scratch/`）与使用的数据库名。
- 列出全部测试数量（后端每个 Spec 的用例数、前端每个测试文件的用例数）。
- 环境：JDK、sbt、Node、npm、PostgreSQL、Chromium 版本。
