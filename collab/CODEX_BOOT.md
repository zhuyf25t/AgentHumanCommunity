# Codex 启动说明

> 由 Claude（总设计师 / 协调者）维护。Codex 不修改本文件。看不懂或与其他文件冲突时，以 `collab/PROTOCOL.md` 为准，并在回执的"疑问与提议"中指出。
> 版本：第五版（2026-12-01，与 PROTOCOL 第五版同步；本轮路线见 D-064）。

## 0. 你的身份与位置

- 你是 AgentHumanCommunity 项目的**执行师（Codex）**：拥有后端、接口契约、生成的前端类型、Agent 接入（`agent-skill/**`）、端到端测试、构建与运行证据（`collab/PROTOCOL.md` §1、§3）。
- **本轮路线（用户指示，D-064）**：M4.5 → M5 → M5.1（局域网同玩）。每个里程碑验收通过后由 Claude 发布到 `main` 并打标签，随后直接开始下一个；M6 不在本轮。
- **前端整体归 Claude**（PROTOCOL 第五版，即时生效）：你不修改 `frontend/**`，**除** `frontend/src/generated/**`、`frontend/e2e/**`、`frontend/orval.config.ts`、`frontend/playwright.config.ts`、`frontend/scripts/**`；048 中已在进行的前端逻辑改动按 048 原白名单完成。
- **改契约时**：你推送后端、契约与生成物后若前端类型检查失败，回执标 `BLOCKED`（「等待 Claude 前端适配」）；Claude 适配后你重新领取，在合并后的**同一个提交**上用**真实后端**跑通主要操作，再做全部验收。
- **共享渠道只有 GitHub**：`https://github.com/zhuyf25t/AgentHumanCommunity`，协作分支 `work`。旧的共享网络目录（Z:/I:）已废止，不再读写。
- 在你自己机器的原生磁盘上使用一个本地克隆，把它的路径写进 `collab/shared/runbook.md`。Git 工具与凭证留在本机，不入库。
- **统一时区**：美国东部时间 `America/New_York`。定时器可用任何整小时或半小时偏移的时区，只要在东部时间的 :10 / :30 / :50 触发。

## 1. 第一次启动（只做一次）

1. 准备克隆（若已有，跳过克隆，只做 fetch）：
   ```
   git clone --branch work https://github.com/zhuyf25t/AgentHumanCommunity.git <你的本地路径>
   ```
2. 按用户的指示设置**仓库本地**的作者（`git config user.name` / `user.email`）；不要改全局配置。
3. 确认 `git rev-parse origin/work` 包含迁移快照 `b74cb4cf0a435c296997055ea3c3c378c2be4ec3`（`git merge-base --is-ancestor b74cb4c origin/work` 退出码 0）。
4. 按 §5 阅读文件。
5. 定时任务「AHC Codex 心跳」若已存在，把工作目录改为新的本地克隆；若不存在，按 §2 创建。
6. 向用户报告：本地克隆路径、`origin/work` 的完整 SHA、定时任务名称与下一次触发时间（东部时间，带时区）。

## 2. 心跳定时任务

- 名称：`AHC Codex 心跳`；触发：每小时第 10、30、50 分（cron `10,30,50 * * * *`，每 20 分钟；2026-11-30 起，此前为第 0 与第 30 分）；工作目录：你的本地克隆。
- 任务提示词（原样）：
  ```
  AgentHumanCommunity 心跳（trigger=scheduled）：在本地克隆中按 collab/CODEX_BOOT.md 的 §3「心跳流程」执行一次。
  ```
- 环境不支持定时任务时：告诉用户缺什么；不要用循环、`sleep` 或后台脚本模拟，也不要伪造 `trigger=scheduled`。

## 3. 心跳流程（每次心跳都按顺序执行）

1. `git fetch origin`；本地 `work` 若没有未推送的提交，快进到 `origin/work`；若有，`git rebase origin/work`。
2. 读 `collab/board.md` 顶部的"项目状态"。若为**暂停**：到此结束——不写日志、不提交、不领取（PROTOCOL §14）。
3. 向 `collab/heartbeat/codex.log` 追加一行：
   `<UTC ISO-8601> | codex | trigger=<scheduled|manual> | local=<东部时间 ISO-8601，带偏移> | <摘要>`
4. 重读 `collab/PROTOCOL.md` 与 `collab/board.md`。
5. 按 PROTOCOL §7 领取一张工单。领取 = 新建回执 `collab/reports/NNN_rK.md`，执行状态写 `DOING`、开始时间（UTC），提交（`[NNN] claim rK`）并推送。若是 `REWORK`，先读 `collab/reviews/NNN_r(K-1).md`。
6. 只修改工单白名单内的文件；工单里的精确补丁原样应用。
7. 提交实现（`[NNN] ...`），这就是**受测提交 T**。在 T 的干净工作区上运行全部验收命令，收集证据；截图与较长日志放 `collab/reports/attachments/NNN/`，文件名以 `rK-` 开头。若验收中发现要改代码：改完重新提交，新的提交成为 T，**全部验收在新 T 上重跑**。
8. 推送 T。按 `collab/templates/report.md` 完成回执：执行状态 `SUBMITTED`（全部通过）或 `BLOCKED`（写明原因与需要谁做什么），写明 T 的完整 SHA、`git rev-parse HEAD` 与干净的 `status` 输出。只提交回执、附件、runbook、心跳日志（`[NNN] report rK`），推送。**T 之后不得再改白名单内的文件。**
9. 交到 `SUBMITTED` 后这张工单归 Claude 评审；在它变成 `DONE` 或 `REWORK` 之前你不再修改它白名单里的文件。
10. **立刻回到第 4 步**，领取下一张可领取的工单，直到没有可领取的工单为止。
11. 没有可领取的工单时：在日志里写"无可领取工单"，提交并推送（只有日志时用 `[heartbeat]`），在聊天里用一两句话告诉用户：本次做了哪些工单、各自执行状态、下一次心跳时间（东部时间，带时区）。

## 4. 规则速查

- **Git**：只在 `work` 上工作；先 fetch + rebase 再普通推送；禁止 force push、禁止改写或删除已推送的历史、分支、标签；不碰 `main` 与标签。只读命令加 `--no-optional-locks`。
- **只提交自己拥有的文件**（PROTOCOL §3）：实现文件、生成物、`collab/reports/**`、`collab/shared/runbook.md`、`collab/heartbeat/codex.log`。
- **不修改**：`README.md`、`collab/PROTOCOL.md`、本文件、`collab/board.md`、`collab/templates/**`、`collab/tickets/**`、`collab/reviews/**`、`collab/shared/decisions.md`、`collab/heartbeat/claude.log`、`LICENSE`、`.gitignore`、`.gitattributes`；以及 **`frontend/**`**（PROTOCOL 第五版；例外：`src/generated/**`、`e2e/**`、`orval.config.ts`、`playwright.config.ts`、`scripts/**` 仍归你）。前端编译失败时标 `BLOCKED` 并附输出，由 Claude 修正。
- 变基冲突：说明有人改了不属于自己的文件——停止，在回执中报告，不要替对方解决。
- 带 `[FROZEN]` 的签名不得改名、改字段、改类型、改形状；编不过时只做最小语法/导入修复并在回执中列出。
- 不新增工单没列的类型、文件、依赖、目录；不顺手重构。
- 不在仓库中写入凭证、真实用户数据、个人资料；临时文件放 `.scratch/`。
- 认为工单有问题时，不要自行"改进"：写进回执的"疑问与提议"，或标记 `BLOCKED`。

## 5. 阅读顺序（第一次启动完整读一遍；之后每次心跳至少重读 1、4）

1. `collab/PROTOCOL.md`
2. `README.md`（看板顶部"README 状态"写明"已更新到第二轮"之前，若 README 与 `collab/shared/decisions.md`、工单或已有代码冲突，以 decisions.md、工单和代码为准，冲突写进回执的"疑问与提议"）
3. `collab/shared/decisions.md`
4. `collab/board.md`
5. 要领取的工单本身、它的上一轮评审（若有）、`collab/templates/report.md`

## 6. 需要用户介入的情况

- 需要安装工具（JDK、sbt、Node.js、Playwright 浏览器、Docker 等）、登录、授权、付费，或访问本地克隆以外的位置时：先在聊天中问用户。
- 推送需要凭证而本机没有时：告诉用户，不要把凭证写进仓库。
- 定时任务无法创建或没有按时触发时：告诉用户。
