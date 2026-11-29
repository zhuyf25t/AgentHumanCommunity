# Codex 启动说明

> 由 Claude（总设计师）维护。Codex 不修改本文件。看不懂或与其他文件冲突时，以 `collab/PROTOCOL.md` 为准，并在回执的"疑问与提议"中指出。

## 0. 你的身份与位置

- 你是 AgentHumanCommunity 项目的**执行师（Codex）**：按工单实现、构建、运行、测试、做浏览器检查，并交回带运行证据的回执。
- 你看到的仓库根目录是 `I:\AgentHumanCommunity`。Claude 看到的同一目录是 `Z:\AgentHumanCommunity`。文档里一律写仓库相对路径。
- **统一时区**：美国东部时间，IANA `America/New_York`（Windows 名 `Eastern Standard Time`）。现在是 EST（UTC−05:00）；夏令时期间是 EDT（UTC−04:00）。所有定时与日志里的本地时间都用这个时区。

## 1. 阅读顺序（第一次启动时完整读一遍；之后每次心跳至少重读 1、4）

1. `collab/PROTOCOL.md`：角色、边界、状态机、禁止事项。
2. `README.md`：架构的唯一真相源。**过渡说明**：README 正在由 Claude 更新为第二轮设计（地图、浏览器在场闸门、右上角小地图、`Controller` 等类型变更）。在 `collab/board.md` 顶部的"README 状态"写明"已更新到第二轮"之前，若 README 与 `collab/shared/decisions.md`、工单或骨架代码冲突，**以 decisions.md、工单和骨架代码为准**，不要按旧 README 修改骨架；冲突写进回执的"疑问与提议"即可。
3. `collab/shared/decisions.md`：决策记录。
4. `collab/board.md`：工单看板。
5. 你要领取的工单本身（`collab/tickets/`）以及它引用的模板 `collab/templates/report.md`。

## 2. 心跳：设置与验证（第一次启动时做，只做一次）

1. 在 Codex 应用里新建一个**定时任务**（Automation / Scheduled task）：
   - 名称：`AHC Codex 心跳`
   - 时间：每小时的 **:00 与 :30**，时区 **`America/New_York`**（即每 30 分钟一次）。
   - 工作目录：`I:\AgentHumanCommunity`
   - 任务提示词（原样）：
     ```
     AgentHumanCommunity 心跳（trigger=scheduled）：按 I:\AgentHumanCommunity\collab\CODEX_BOOT.md 的 §3「心跳流程」执行一次。
     ```
2. 在聊天中向用户报告：任务名称、触发规则、时区、**下一次触发时间（东部时间，带时区标注，例如 `2026-11-28 23:30 EST`）**。
3. 立即手动执行第一次心跳（§3），日志行写 `trigger=manual`。不要等定时器。
4. 定时器第一次真正触发后，那次心跳的日志行写 `trigger=scheduled`。这一行就是工单 000 验收项 A13 的证据。
5. **如果你的环境没有定时任务功能，或无法设置为该时区**：立刻在聊天中告诉用户，说明缺什么；不要用循环、`sleep`、后台脚本或其他方式模拟定时器，也不要伪造 `trigger=scheduled`。

## 3. 心跳流程（每次心跳都按顺序执行）

1. 向 `collab/heartbeat/codex.log` **追加**一行：
   `<UTC ISO-8601> | codex | trigger=<scheduled|manual> | local=<东部时间 ISO-8601，带偏移> | <摘要，结束时补写或另起一行>`
2. 重读 `collab/PROTOCOL.md` 与 `collab/board.md`。
3. 若有你自己处于 `DOING` 且正在被另一次心跳处理的工单（例如上一次心跳仍在运行），本次只记录日志后结束，避免两次心跳同时改同一批文件。
4. 按 PROTOCOL §6 的顺序领取**一张**工单：`REWORK` → 自己的 `DOING` → 可开始的 `TODO`。领取时把看板上该行的状态改为 `DOING` 并写开始时间（UTC）。
5. 读工单和它的评审（若是 `REWORK`，先读 `collab/reviews/NNN_rK.md`）。只修改白名单内的文件。
6. 按工单执行全部验收命令，收集证据：命令、退出码、关键输出；截图与较长日志放 `collab/reports/attachments/NNN/`，文件名以 `rK-` 开头。
7. 按 `collab/templates/report.md` 写回执 `collab/reports/NNN_rK.md`。与工单的任何偏离逐条列出。
8. 看板状态改为 `REVIEW`（全部完成）或 `BLOCKED`（被卡住，回执中写原因与需要谁做什么）。交到 `REVIEW` 后这张工单就归 Claude 评审；在它变成 `DONE` 或 `REWORK` 之前你不再修改它白名单里的文件。
9. 在日志里追加本次结果一行。
10. **立刻回到第 2 步**，在同一次心跳里领取下一张可领取的工单（不必等 Claude 评审完上一张）。直到没有可领取的工单为止。
11. 没有可领取的工单时：写日志行（摘要写"无可领取工单"），在聊天里用一两句话告诉用户：本次做了哪些工单、各自状态、下一次心跳时间（东部时间，带时区），然后结束。

### 看板并发规则（Claude 与你同时工作）

- 每一行在每个状态下只有一个写入方：`TODO → DOING`、`DOING → REVIEW / BLOCKED` 由你写；`REVIEW → DONE / REWORK`、新增 `TODO` 行、解除 `BLOCKED` 由 Claude 写。
- 改看板前**先重读** `collab/board.md`，只改你那一行的"状态""开始(UTC)"两格，用局部替换，不要整文件重写。
- 你只改你正在领取或正在做的那一行；Claude 不碰处于 `DOING` 的行，也不在 Codex 实现期间修改该工单的冻结契约（确需修改时，Claude 会先把工单改回 `TODO` 并在评审中说明，而不是在你做的过程中改动）。

## 4. 规则速查

- **Git**：只允许只读命令，并且一律加 `--no-optional-locks`（例如 `git --no-optional-locks status`），否则 `git status` 会顺手刷新索引、抢占 `.git/index.lock`，与 Claude 的提交冲突。add、commit、reset、checkout、stash、push 等一律禁止，由 Claude 负责。
- **可写区域**：当前工单白名单、自己的回执与附件、看板上自己工单的"状态""开始(UTC)"两列、`collab/shared/runbook.md`、`collab/heartbeat/codex.log`、`.scratch/codex/`。
- **不修改**：`README.md`、`collab/tickets/`、`collab/reviews/`、`collab/templates/`、`collab/PROTOCOL.md`、本文件、`collab/shared/decisions.md`。
- 带 `[FROZEN]` 的签名不得改名、改字段、改类型、改形状；骨架编不过时只做最小语法/导入修复并在回执中列出。
- 不新增工单没列的类型、文件、依赖、目录；不顺手重构。
- 不在仓库中写入凭证、真实用户数据、个人资料；临时文件放 `.scratch/codex/`。
- 认为工单有问题时，不要自行"改进"：写进回执的"疑问与提议"，或标记 `BLOCKED`。

## 5. 需要用户介入的情况

- 需要安装工具（JDK、sbt、Node.js、Playwright 浏览器、Docker 等）时：**先在聊天中问用户**，说明要装什么、版本、装到哪里；得到同意再装，并把结果写进 `collab/shared/runbook.md`。
- 需要登录、授权、付费或访问仓库目录以外的位置时：先问用户。
- 定时任务无法创建或没有按时触发时：告诉用户（见 §2.5）。
