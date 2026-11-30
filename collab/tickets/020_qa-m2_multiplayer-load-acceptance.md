# 020 · M2 里程碑验收：10 名玩家同时在线的负载验收 + M1 回归

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M2 |
| 层-模块 | qa-m2 |
| 依赖 | **019 DONE**（领取前提） |
| 版本 | v1（2026-11-30） |

## 1. 目标

证明候选提交 M 在 **10 名玩家同时在线、持续行走** 时仍然流畅、正确：服务器及时处理每个 `Step`，`Roster` 保持 10 Hz，所有玩家互相可见，没有误判的 `Correction`、没有掉线；同时 M1 的全部检查仍然通过。通过且 Claude 验收后，`main` 快进到 M 并打标签 `m2`。

## 2. 候选提交 M 的产生方式（与 014 相同）

1. 领取后只新增 §3 的 `frontend/e2e/m2-load.spec.ts`，提交并推送，得到 T = 候选 M。
2. T 相对 019 的受测提交，`collab/` 以外只多这一个文件。
3. §6 全部在 T 的独立干净工作区与**新建空库**上运行。

## 3. 允许修改的文件（白名单）

- `frontend/e2e/m2-load.spec.ts`（新建）
- `collab/reports/020_rK.md`、`collab/reports/attachments/020/**`
- `collab/shared/runbook.md`（补充负载测试的运行方式）

## 4. `m2-load.spec.ts` 的规格

- **机器人不渲染画面**：每个机器人一个独立的浏览器上下文，先用 `request` 注册（每次随机 handle），然后打开同源的轻量页面 `http://localhost:5173/api/v1/world/info`（JSON，无前端代码），在该页面里 `new WebSocket(location.origin.replace("http", "ws") + "/ws")`——浏览器自动带上会话 Cookie 与正确的 `Origin`。所有逻辑用 `page.evaluate` 在页面内运行，结果以 JSON 返回给测试。
- **10 个机器人**同时连接，全部从出生点 (61, 35) 附近开始。每个机器人在收到自己的 `Status` 后，沿 y = 35.5 在 x ∈ [58.5, 64.5] 之间来回行走：每 100 ms 发一个 `Step`，每步 0.2 格（2.0 格/秒，低于步速 2.5），到端点折返（这段路全部可走，见 013/014 的行走证据；若某格不可走，以页面加载的地形检查结果为准并在回执中说明调整）。
- 持续 **60 秒**。每个机器人记录：发送的 `Step` 数、收到的 `Status` / `Correction` / `Roster` / `Gone` 数、每个 `Step` 到下一个 `Status` 的时间（毫秒）、`Roster` 中他人数量的序列、WebSocket 是否关闭。
- 同时打开**一个真实渲染的观察者页面**（第 11 个账号，正常的世界页，前台），每 5 秒读取 `nearby-count` 与 `connection-state`。

| # | 断言 |
|---|---|
| L1 | 每个机器人：`Correction` = 0 |
| L2 | 每个机器人：收到的 `Status` ≥ 发送 `Step` 数的 95% |
| L3 | 每个机器人：`Step` → `Status` 的 p95 ≤ 250 ms，最大值 ≤ 1000 ms |
| L4 | 每个机器人：60 秒内收到的 `Roster` ≥ 540（≥ 9 Hz）；最后 5 秒内每个 `Roster` 都含另外 9 个机器人与观察者（视野内全部可见） |
| L5 | 每个机器人：WebSocket 从未关闭；`Gone` = 0 |
| L6 | 观察者：每次采样 `connection-state = 已连接`、`nearby-count = 附近 10 人` |

## 5. 禁止事项

- 不修改除 §3 以外的任何文件；不修复发现的问题——记录并 `BLOCKED`，由 Claude 开工单。
- 不为通过而放宽 §4 的阈值；阈值有疑问写进"疑问与提议"。

## 6. 验收

全部在 T 的独立干净工作区与新建空库上运行。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `git rev-parse HEAD`；`git --no-optional-locks status --porcelain` | = T；空 | 输出 |
| A2 | `cd frontend; npm ci` | 0 | 输出摘要 |
| A3 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表与测试数量 |
| A4 | A3 后 `git status --porcelain` | 空 | 输出 |
| A5 | 空库启动 `sbt run` 与 `npm run dev`；`npx playwright test --workers=2 e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts` | 一次运行全部通过 | 测试输出 |
| A6 | 同一环境 `npx playwright test --workers=1 e2e/m2-load.spec.ts` | L1–L6 全部通过 | 测试输出；每个机器人的统计表 `rK-load-stats.txt`（含 p50 / p95 / max）；观察者截图 `rK-load-observer.png` |
| A7 | 同一环境 `npx playwright test e2e/m1-presence.spec.ts` | P1–P3 全部通过（有头、去掉三个反节流参数） | 测试输出；采样序列 |
| A8 | 被覆盖的已提交截图先复制到本工单附件目录，再 `git restore` | 工作区干净 | `status` 输出 |

## 7. 回执要求

- 受测提交 T = 候选 M；工作区路径与数据库名；环境与浏览器版本。
- A6 期间后端进程的 CPU 占用大致水平（任务管理器或 `Get-Process` 采样即可），作为后续容量估算的参考。
