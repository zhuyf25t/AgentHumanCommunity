# 014 · M1 里程碑验收：浏览器在场三场景 + 全部 M1 检查

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | qa-m1 |
| 依赖 | 004–013、016、017 全部 DONE（见看板）；基线 = 领取时的 `origin/work` |
| 版本 | v2（2026-11-30）：A6 改为 `--workers=2`（评审 018_r1 §2：6 个 worker 会使测试机降到 2 fps 以下，测试前提不成立）。r2 不新增文件，见评审 014_r1 §4 |

## 1. 目标

证明一个候选提交 M 完整实现了 README §16 的 M1：注册登录、名片、真实地图渲染、WASD 行走与服务器校验、小地图与穿越、MP、单窗口接管，以及**人类侧浏览器在场**在真实、有头、未禁用后台节流的浏览器里的三个场景。本工单通过且 Claude 验收后，`main` 快进到 M 并打标签 `m1`（PROTOCOL §12）。

## 2. 候选提交 M 的产生方式

本工单需要新增一个浏览器测试文件，因此 M 不是事先指定的，而是**本工单的受测提交 T**：

1. 领取后，只新增 §3 白名单中的 `frontend/e2e/m1-presence.spec.ts`，提交并推送，得到 T。
2. T 的父提交必须是领取时的 `origin/work`（或其后只含 `collab/**` 改动的提交）；T 相对 004–013、016、017 各自受测提交之后的实现文件，除本 spec 外没有任何改动。Claude 会用 `git diff <各受测提交> T -- <各白名单>` 核对。
3. §6 的全部验收都在 **T 的独立、干净的工作区**中运行（`git worktree add .scratch/<目录> T`），并使用**新建的空数据库**。

## 3. 允许修改的文件（白名单）

- `frontend/e2e/m1-presence.spec.ts`（新建）
- `collab/reports/014_rK.md`、`collab/reports/attachments/014/**`
- `collab/shared/runbook.md`（补充有头浏览器的运行方式）

不修改任何其他文件；检查中被覆盖的已提交截图必须还原。

## 4. `m1-presence.spec.ts` 的规格

- 文件内用 `test.use(...)` 设定：Chromium **有头**（`headless: false`），`launchOptions.ignoreDefaultArgs` 去掉 `--disable-background-timer-throttling`、`--disable-backgrounding-occluded-windows`、`--disable-renderer-backgrounding` 三个参数；视口 1440×900。不修改 `playwright.config.ts`。
- 两个账号：A（被测）与 B（观察者，始终在前台的独立浏览器上下文），都通过 UI 或 API 注册，进入世界后都在出生点附近。观察点是 B 的世界页 `nearby-count`（`附近 N 人`）——它来自服务器的 `Roster`，代表服务器认为 A 是否在世界中。
- 每个场景开始前确认 B 的 `nearby-count ≥ 1`。

| # | 场景 | 操作 | 期望 |
|---|---|---|---|
| P1 | **后台标签页** | A 的世界页打开后，在 A 的同一浏览器上下文中新开一个标签页（例如 `/people`）并 `bringToFront()`，使 A 的世界页进入后台；保持 **≥ 6 分钟**；期间每 10 秒读取一次 B 的 `nearby-count` 与 A 世界页的 `document.visibilityState` | A 的世界页 `visibilityState = "hidden"`（至少采样到一次以证明真的在后台）；B 的 `nearby-count` 在每次采样中都 ≥ 1；6 分钟后把 A 的世界页切回前台，`connection-state = 已连接`，且这段时间内 A 的页面**没有发生重连**（在页面中记录收到 `Welcome` 的次数，仍为 1） |
| P2 | **关闭最后一个页面** | 关闭 A 的全部世界页（关闭标签页，不是刷新）；每 5 秒读取 B 的 `nearby-count` | 关闭后 85 秒内的每次采样都 ≥ 1；关闭后 100 秒内出现 0 并保持（宽限 90 秒 + 扫描与 Roster 间隔） |
| P3 | **宽限期内重新打开** | 关闭 A 的全部世界页，30 秒后重新打开 A 的世界页（同一会话）；从关闭起每 5 秒读取 B 的 `nearby-count`，持续 120 秒 | 120 秒内每次采样都 ≥ 1；A 重新打开后位置与关闭前相同（同一格） |

- 每个场景把采样序列（相对时间、`nearby-count`、A 的 `visibilityState` 或连接状态）写入附件文本；测试本身用断言判定。
- 若本机无法运行有头浏览器（例如没有桌面会话），不要改成无头：执行状态写 `BLOCKED`，说明原因，由用户安排环境。

## 5. 禁止事项

- 不修改除 §3 以外的任何文件；不修复检查中发现的问题——记在回执中并 `BLOCKED`，由 Claude 开工单。
- 不在无头模式或保留反节流参数的情况下宣称 P1–P3 通过。

## 6. 验收

全部在 T 的独立干净工作区与新建空库上运行。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `git rev-parse HEAD`；`git --no-optional-locks status --porcelain` | = T；空 | 输出 |
| A2 | `cd frontend; npm ci` | 0 | 输出摘要 |
| A3 | `powershell -NoProfile -File scripts/verify.ps1` | 0；后端、前端测试全部通过 | 汇总表与测试数量 |
| A4 | A3 后 `git status --porcelain` | 空（契约导出与生成物确定） | 输出 |
| A5 | `node --test scripts/map/`；`node scripts/map/check-map.mjs` | 0；连通 ≥ 80% | 输出 |
| A6 | 空库启动 `sbt run` 与 `npm run dev`；`npx playwright test --workers=2 e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts` | 全部通过（一次运行即通过；不允许以复跑代替） | 测试输出；`m1-walk` 的 "D 2s" 行 |
| A7 | 同一环境 `npx playwright test e2e/m1-presence.spec.ts` | P1–P3 全部通过 | 测试输出；`rK-presence-samples.txt`；P1 期间 A 的世界页切回前台时的截图 `rK-p1-back.png`；P2 宽限期内与期满后 B 的截图 `rK-p2-during.png`、`rK-p2-after.png` |
| A8 | 被覆盖的已提交截图先复制到本工单附件目录，再在工作区中 `git restore` | 工作区干净 | `status` 输出 |

## 7. 回执要求

- 受测提交 T = 候选 M 的完整 SHA；工作区路径与数据库名。
- 浏览器版本、有头 / 无头、实际的启动参数（证明三个反节流参数已去掉）。
- 全部测试数量（后端每个 Spec、前端每个测试文件、每个 e2e 文件）。
