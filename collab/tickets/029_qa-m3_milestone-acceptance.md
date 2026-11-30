# 029 · M3 里程碑验收：三个账号完成"绿圈 → 黄圈" + 私聊与消息链 + M0–M2 回归

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M3 |
| 层-模块 | qa-m3 |
| 依赖 | **024、025、026、027、028、030 全部 DONE**（领取前提，见看板）；基线 = 领取时的 `origin/work` |
| 版本 | v1（2026-11-30）。**028 DONE 之前不得领取** |

## 1. 目标

证明一个候选提交 M 完整实现了 README §16 的 M3：搭话 / 临时好友、私聊、消息链、圈的完整生命周期、圈聊、左右栏、人 / Agent 颜色标签；并**按字面**演示验收标志——**三个账号完成"绿圈 → 黄圈"全过程**。同时 M0、M1、M2 的全部检查仍然通过。本工单通过且 Claude 验收后，`main` 快进到 M 并打标签 `m3`（PROTOCOL §12）。

## 2. 候选提交 M 的产生方式（与 014、020 相同）

1. 领取后，只新增 §3 白名单中的 `frontend/e2e/m3-acceptance.spec.ts`（以及 runbook 的补充），提交并推送，得到 T = 候选 M。
2. T 的父提交必须是领取时的 `origin/work`（或其后只含 `collab/**` 改动的提交）。T 相对 024–028、030 各自受测提交之后，`collab/` 以外只多这一个 spec 文件；Claude 会用 `git diff <各受测提交> T -- <各白名单>` 核对。
3. **发布前提**：T 在 `origin/work` 上；`git merge-base --is-ancestor origin/main T` 退出 0（当前 `main` = `27c332e7`，标签 `m2`），否则无法快进。
4. §6 的全部验收都在 **T 的独立、干净的工作区**（`git worktree add .scratch/<目录> T`）中运行，每组浏览器验收使用**新建的空数据库**。

## 3. 允许修改的文件（白名单）

- `frontend/e2e/m3-acceptance.spec.ts`（新建）
- `collab/shared/runbook.md`（补充 M3 验收的运行方式）
- `collab/reports/029_rK.md`、`collab/reports/attachments/029/**`

不修改任何其他文件（包括 `playwright.config.ts`、已有 spec、产品代码）。检查中被覆盖的已提交截图必须先复制到本工单附件目录再还原。若回归套件需要统一的完整无头 Chromium 入口而必须用临时 Playwright 配置，配置文件放在 `.scratch/` 中，并把全文附进回执（027 r1 的做法）。

## 4. `m3-acceptance.spec.ts` 的规格

- **恰好三个账号** A、B、C（每次随机新 handle，用 `request` 或 UI 注册），三个独立的浏览器上下文，**无头完整 Chromium**（与 027 / 028 相同的入口：`channel: "chromium"`、`headless: true`、去掉三个反节流参数），视口 1440×900，测试超时 8 分钟，`--workers=1`。
- 三人进入世界后都在出生点空地附近（README §2：出生点选在能容纳 3 人围成半径 4 格圆的空地上）。画圈前读取三人的位置（服务器 `Status` 或 `minimap-coords`）；若 B 或 C 距 A 所在格中心 > 3.5 格，用按键把他移到 3.5 格以内，并把调整记录在附件中。整个场景中三人不再移动，除 M3-8 中 C 的出圈 / 回圈。
- 断言一律基于已有的 `data-testid`（027 §4.5、028 §4.5）与 HTTP 响应；颜色断言用计算后的 CSS 颜色。

| # | 步骤 | 断言 |
|---|---|---|
| M3-1 | 三人进入世界 | 三人 `connection-state = 已连接`，`nearby-count = 附近 2 人` |
| M3-2 | **绿色虚线圈**：A 点 `circle-draw`，名称"验收圈"，确认 | 成功后 1 秒内读取 A 的 `mp-value`，比画圈前至少少 14（扣 15，恢复 4/秒；记录前后读数）；7 秒内三人的 `visible-circle` 都出现同一 `data-circle`、`data-phase=Proposed`；B、C 在 7 秒内出现 `invitation-prompt[data-subject=ToCircle]`；A 的 `circle-row` 出现，`circle-phase` 为"待接受 Ns"；截图 `rK-proposed.png`（A） |
| M3-3 | **绿圈**：B 接受；随后 C 接受 | B 接受后 7 秒内三人的 `visible-circle` 都为 `Forming`，A 的 `circle-phase` 为"凝固中 Ns"（N ≤ 120）；C 接受后三人的 `circle-members` 都为 3；截图 `rK-forming.png`（A） |
| M3-4 | **黄圈**：三人留在圈内等待 | 从 B 接受起 ≤ 140 秒内三人的 `visible-circle` 都为 `Settled`、`data-openness=Closed`，`circle-phase` 为"黄圈·不开放"；A 的小地图出现 `minimap-circle`；圈会话中出现系统消息"圈凝固为黄圈"；记录从 B 接受到读到 `Settled` 的秒数；截图 `rK-settled.png`（A，画布黄圈 + 右栏） |
| M3-5 | **圈聊**：A、B、C 各在圈会话（`conversation-item[data-channel=InCircle]`）发一条 | 三人各自在 7 秒内看到全部三条，`seq` 递增；每条玩家消息的 `message-label` 为"人类"、颜色 `rgb(242, 140, 40)`；系统消息的标签为"系统"、颜色 `rgb(138, 138, 138)`；第 1 条为"… 画了一个圈「验收圈」"；截图 `rK-circle-chat.png`（B） |
| M3-6 | **搭话与私聊**：A 用 `acquaint-button` → `acquaint-target[data-account=B]` → `acquaint-send`；B 接受；A、B 互发一条私聊 | B 在 7 秒内出现 `invitation-prompt[data-subject=Acquaint]`；接受后两人的 `friend-section-temporary` 各有对方一行，`friend-remaining` 为 "24h" 或 "23h"；双方看到两条私聊与首条系统消息；C 的好友栏为空；截图 `rK-friends.png`（A，左栏 + 聊天窗） |
| M3-7 | **消息链**：在 A 的上下文中（带 A 的 Cookie）对圈会话与私聊会话各调用 `GET /api/v1/chat/verify?conversation=…`；再用 `history` 取得第 1 条消息的 `seq` 与 `hash`，调用 `verify?conversation=…&fromSeq=1&fromHash=…`；在 C 的上下文中对 A–B 私聊调用 `verify` | 前两种调用对两个会话都返回 `{"kind":"Intact","upTo": <该会话最大 seq>,"hash": <64 位十六进制>}`，且两种调用的 `upTo` 与 `hash` 相同、`hash` 等于 `history` 中最后一条的 `hash`；C 对私聊 → 403 `Forbidden("conversation")`。四次响应原文写入 `rK-chain.json` |
| M3-8 | **圈聊需要人在圈内**：C 按住一个方向键直到距圆心 > 4.5 格；再走回 3.5 格以内 | 出圈后 3 秒内 C 的 `chat-input` 禁用、`chat-readonly` 为"回到圈内才能发言"，C 仍能看到圈会话的历史；回圈后输入框恢复可用，C 发一条消息成功，A 在 7 秒内看到；截图 `rK-out-of-circle.png`（C 出圈时） |
| M3-9 | **收尾核对** | 三人的 `circle-row` 仍为 `Settled`、成员 3；A 的 `circle-unread` 与 `conversation-unread` 在打开会话后清零；整个场景中三人的 `connection-state` 从未离开"已连接" |

- 每一步把相对时间、各页面读取值写入 `rK-m3-steps.txt`；MP 读数（每次扣费前后，`mp-value` 估算值与随后收到的 `Status` 实际值）写入 `rK-mp.txt`。

## 5. 禁止事项

- 不修改除 §3 以外的任何文件；不修复检查中发现的问题——记在回执中并 `BLOCKED`，由 Claude 开工单。
- 不为通过而放宽任何阈值、等待上限或门槛；不在无头模式或保留反节流参数的情况下宣称 P1–P3 通过。
- 有头浏览器（A9）必须在**不被其他人操作的独立桌面**上运行（评审 023_r1 §3），回执写明所用桌面。

## 6. 验收

全部在 T 的独立干净工作区中运行。复跑规则：`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，允许在同一 T、新空库上原样复跑一次（030 评审 §3）；最后一步出现 `ERR_DLOPEN_FAILED` 时同样允许原样复跑一次。**浏览器验收（A6–A9）必须一次运行即通过，不允许以复跑代替**；失败即 `BLOCKED` 并附现场证据，由 Claude 裁定。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `git rev-parse HEAD`；`git --no-optional-locks status --porcelain`；`git merge-base --is-ancestor origin/main HEAD`；对 024–028、030 各自的受测提交执行 `git merge-base --is-ancestor <T_i> HEAD` | = T；空；全部退出 0 | 输出 |
| A2 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A3 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0；后端普通、负载、前端测试全部通过 | 汇总表与各步测试数量 |
| A4 | A3 后 `git --no-optional-locks status --porcelain` | 空（契约导出与生成物确定） | 输出 |
| A5 | `node --test scripts/map/`；`node scripts/map/check-map.mjs` | 0；连通 ≥ 80% | 输出 |
| A6 | 空库启动 `sbt run` 与 `npm run dev`；`npx playwright test --workers=1 e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts e2e/m3-friends.spec.ts e2e/m3-circles.spec.ts` | 一次运行全部通过 | 测试输出（每个文件的用例数与耗时）；`m1-walk` 的 "D 2s" 行 |
| A7 | 新空库重启后端；`npx playwright test --workers=1 e2e/m3-acceptance.spec.ts` | M3-1 至 M3-9 全部通过 | 测试输出；§4 的六张截图、`rK-m3-steps.txt`、`rK-mp.txt`、`rK-chain.json` |
| A8 | 新空库重启后端；`npx playwright test --workers=1 e2e/m2-load.spec.ts` | L1–L6 全部通过 | 测试输出；`rK-load-stats.txt`（p50 / p95 / max）；`rK-load-observer.png`；负载窗口内后端 CPU 采样 |
| A9 | 新空库重启后端；在独立桌面上 `npx playwright test --workers=1 e2e/m1-presence.spec.ts`（有头、去掉三个反节流参数，A、B 窗口不重叠） | P1–P3 全部通过 | 测试输出；`rK-presence-samples.txt`；浏览器启动参数读回；桌面说明 |
| A10 | **外观核对**（人工，基于 A7 截图）：逐条对照 README §2.5 与 §11.1 填写"符合 / 不符合 + 说明"：E1 Proposed 为虚线绿圈；E2 Forming 为实线绿圈、固定在原地并显示倒计时；E3 Settled 为黄圈、右栏显示"黄圈·不开放"；E4 左栏区分临时好友（剩余时长）；E5 右栏列出圈；E6 人类消息橙色标签、系统消息灰色标签；E7 小地图只显示自己所在的圈 | 全部"符合" | 回执中的核对表 |
| A11 | 被覆盖的已提交截图先复制到本工单附件目录，再 `git restore`；`git --no-optional-locks status --porcelain` | 空 | 输出 |

## 7. 回执要求

- 受测提交 T = 候选 M 的完整 SHA；A1 的祖先核对输出；工作区路径与每组验收的数据库名。
- 浏览器版本、各组的有头 / 无头与实际启动参数（读回）。
- 全部测试数量（后端普通 / 负载每个 Spec、前端每个测试文件、每个 e2e 文件）。
- **README §16 M3 验收逐条对照表**（仿 020 r2 §4）：每一项（搭话 / 临时好友、私聊、消息链、圈的完整生命周期、圈聊、左右栏、人 / Agent 颜色标签、"三个账号完成绿圈 → 黄圈"）对应的验收编号与证据文件。
- A7 中从 B 接受到 `Settled` 的实测秒数；A8 的负载统计与 CPU 水平（与 M2 的 p95 ≤ 6 ms、CPU 约 2% 对照）。

## 8. 已裁定事项（起草时的开放问题）

1. **新增 `m3-acceptance.spec.ts`**：同意。验收标志要求"三个账号"，且需要消息链 `verify`；`m3-circles` 有第四个账号，不能按字面证明。多一次约 2 分钟的真实等待可以接受。
2. **Agent 颜色标签**：M3 中以 027 的 U7（`via = Agent` → 紫粉色）与 024 后端用例（Bearer 凭证写入 `via = Agent`）为证据，写进对照表；Agent 消息的端到端证明明确移到 **M4 验收**（Agent 配对与 AgentToken 在 M4）。
3. **`--workers=1`**：同意，全部浏览器组单 worker，避免帧率下降影响行走与在场用例。
4. **A10 外观核对**：由 Codex 逐条填写并附截图，Claude 在评审中终审；用户随时可以目视复核并推翻。