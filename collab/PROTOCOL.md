# Claude ↔ Codex 协作协议

> 本协议由 Claude（总设计师）维护。Codex（执行师）每次心跳都必须遵守本协议的当前版本。
> 架构的唯一真相源是仓库根目录的 `README.md`；本协议只规定"怎么协作"，不规定"做什么"。

## 1. 角色与边界

| | Claude（总设计师） | Codex（执行师） |
|---|---|---|
| 负责 | 架构、类型与签名、前端视觉打底、工单、静态代码评审、Git 与发布 | 按工单实现、构建、运行、测试、浏览器检查、提交运行证据 |
| 运行项目 | **从不**。Claude 的机器上没有项目运行环境；所有构建、测试、浏览器检查都写进工单，由 Codex 执行 | **必须**。回执中没有运行证据的验收项视为未完成 |
| Git | 唯一执行 Git 写操作的一方（add / commit / push） | **禁止**任何 Git 写操作（commit、add、reset、checkout、stash、push 等）。只允许 `git status`、`git diff`、`git log` 这类只读命令 |
| 可写区域 | 全仓库 | 当前工单"允许修改的文件"白名单 + 自己的回执与附件 + `collab/board.md` 中自己的状态列 + `collab/shared/runbook.md` + `collab/heartbeat/codex.log` + `.scratch/codex/` |

## 2. 两侧路径

同一个目录在两台机器上的挂载点不同：

- Claude：`Z:\AgentHumanCommunity`
- Codex：`I:\AgentHumanCommunity`

**所有文档、工单、回执中一律使用仓库相对路径**（例如 `backend/build.sbt`），不写盘符。

## 3. 目录

```
collab/
├── PROTOCOL.md          本文件
├── CODEX_BOOT.md        Codex 的启动说明与心跳流程
├── board.md             工单看板：唯一的状态源
├── templates/           工单 / 回执 / 评审模板
├── tickets/             Claude → Codex：NNN_层-模块_主题.md
├── reports/             Codex → Claude：NNN_rK.md
│   └── attachments/NNN/ 回执附件（截图、日志节选）
├── reviews/             Claude 的评审：NNN_rK.md
├── heartbeat/
│   ├── claude.log       Claude 每次心跳追加一行
│   └── codex.log        Codex 每次心跳追加一行
└── shared/
    ├── decisions.md     架构决策记录（Claude 写，Codex 读）
    └── runbook.md       本地运行手册（Codex 维护，Claude 读）
```

## 4. 命名

- 工单：`NNN_层-模块_主题.md`。`NNN` 三位编号，从 `000` 开始，永不复用。
  - 层：`be` 后端 · `fe` 前端 · `ct` 契约 · `db` 数据库 · `sk` Agent Skill · `ops` 部署 · `qa` 测试 · `map` 地图与素材
  - 例：`004_be-world_walk-grid-and-pathfinding.md`
- 回执：`reports/NNN_rK.md`，K 从 1 开始，每次返工加 1。
- 评审：`reviews/NNN_rK.md`，与回执轮次一一对应。
- 附件：`reports/attachments/NNN/`，文件名以轮次开头，例如 `r1-world-idle.png`、`r1-sbt-test.txt`。

## 5. 工单状态机

```
TODO ──(Codex 领取)──► DOING ──(Codex 交回执)──► REVIEW ──(Claude 评审)──► DONE
                         │                                    │
                         └──► BLOCKED                         └──► REWORK ──(Codex 领取)──► DOING
```

- Codex 只能写入：`DOING`、`REVIEW`、`BLOCKED`。
- Claude 只能写入：`TODO`、`DONE`、`REWORK`（以及解除 `BLOCKED` 后改回 `TODO`）。
- `DOING` 行必须写开始时间：看板上的 `DOING` 就是"Codex 正在运行的工单"。

## 6. 领取规则（Codex）

每次心跳按以下顺序，只领取**一张**：

1. 状态为 `REWORK` 的工单（编号最小者）。
2. 自己处于 `DOING` 的工单（上次未完成）。
3. 状态为 `TODO`、依赖全部为 `DONE`、且其文件白名单与所有 `REVIEW` 中工单的白名单**不重叠**的工单（编号最小者）。

白名单不重叠这一条保证了 Claude 能按路径分别提交每张工单（Claude 用 `git add <白名单路径>` 提交）。判断重叠时不计入所有工单共用的协作文件：`collab/board.md`、`collab/heartbeat/codex.log`、各自的回执与附件目录。

交完一张 `REVIEW` 后，Codex 在同一次心跳里继续按上面的顺序领取下一张，直到没有可领取的工单。

## 7. 工单、回执、评审的格式

分别见 `templates/ticket.md`、`templates/report.md`、`templates/review.md`。要点：

- **工单**给出精确边界：白名单、冻结签名、行为规格、禁止事项、验收命令与期望结果、需要的证据。
- **回执**给出运行证据：执行过的命令、退出码、关键输出、截图；与工单的任何偏离都必须列出。
- **评审**给出结论：`DONE` 或 `REWORK`；`REWORK` 时逐条列出必须修改的点，并说明是否需要重跑哪些验收项。

## 8. 冻结签名与骨架文件

- 带 `// [FROZEN]`（Scala/TS）或 `<!-- [FROZEN] -->`（Markdown）标记的类型、字段、函数签名、端点路径，Codex **不得改变**名称、字段、类型或形状。
- 骨架文件中 Claude 写下的实现占位（`???`、`TODO(ticket NNN)`）是 Codex 要填充的地方。
- 若 Claude 的骨架文件**编译不通过**：Codex 只允许做最小的语法/导入修复，并在回执的"偏离"一节逐条列出（文件、行、原文、改后、原因）。任何涉及名称、字段、类型、形状的修改都不允许——改为 `BLOCKED` 并附编译器输出。
- 依赖版本：若工单中固定的某个依赖版本无法解析，Codex 可以换成同一主版本中能解析的最近版本，并在回执中列出。

## 9. 禁止事项（适用于所有工单）

- 不新增工单未列出的类型、文件、依赖、目录、抽象层。
- 不"顺手"重构、不改格式化风格、不改白名单以外的文件。
- 不修改 `README.md`、`collab/tickets/`、`collab/reviews/`、`collab/templates/`、`collab/PROTOCOL.md`、`collab/CODEX_BOOT.md`、`collab/shared/decisions.md`。
- 不在仓库中写入凭证、真实用户数据、个人资料。临时文件放 `.scratch/codex/`（已被 Git 忽略）。
- 认为工单有问题时：不要自行"改进"，写进回执的"疑问与提议"，或标记 `BLOCKED`。

## 10. 证据要求

- 命令输出：给出命令、退出码，以及能证明结论的关键行（不要整段粘贴上千行；完整日志放附件，单个附件 ≤ 1MB）。
- 截图：PNG，放附件目录，在回执中列出文件名与它证明了什么。
- 浏览器检查：写明浏览器、版本、是否有头模式、启动参数。**凡是涉及后台标签页的检查，必须去掉 Playwright 默认附带的反节流参数**（工单会给出具体参数）。

## 11. 心跳

- **统一时区**：美国东部时间，IANA `America/New_York`（Windows 名 `Eastern Standard Time`；当前为 EST，UTC−05:00，夏令时期间为 EDT，UTC−04:00）。两侧的定时器都按这个时区设置。
- Codex：每 30 分钟一次，在东部时间每小时的 **:00 与 :30**。流程见 `CODEX_BOOT.md`。每次心跳开始时向 `collab/heartbeat/codex.log` 追加一行。
- Claude：每 60 分钟一次，在东部时间每小时的 **:00**。每次心跳开始时向 `collab/heartbeat/claude.log` 追加一行。流程：评审所有 `REVIEW` → 写评审 → 改状态 → 提交已通过的工单 → 视需要派发新工单 → 里程碑全部通过时推送到 `main`。
- 有可立即开始的工单时，不必等下一次心跳（用户可以直接唤醒任一方）。
- **两侧并行工作**：Claude 在线时，回执一到就评审、工单一准备好就派发；Claude 的整点心跳只是空闲时的兜底。Codex 交一张 `REVIEW` 后立即领取下一张可领取的工单；半点/整点心跳负责在空闲后重新开工。同一时刻只有一个 Claude 协调者。
- 工单在 `REVIEW` 期间保持 `REVIEW`，直到 Claude 验收（`DONE`）或退回（`REWORK`）。
- 心跳日志格式（每行一条）：`<UTC ISO-8601> | <claude|codex> | trigger=<scheduled|manual> | local=<东部时间 ISO-8601，带偏移> | <本次动作摘要>`
- `trigger=scheduled` 只能由定时器触发的那次心跳写；用户手动唤醒或启动时的第一次写 `trigger=manual`。不得为了凑验收项而伪造 `scheduled`。

## 12. 发布

- 只有 Claude 推送，只推送到 `main`，只用普通推送（不强推、不改历史）。
- 每个里程碑（M0、M1……）全部工单 `DONE` 且里程碑验收通过后推送一次；Claude 向用户报告：里程碑、提交哈希、实际通过的验收项。
- 课件、个人笔记、`prompt.txt`、凭证、真实用户数据、临时输出不入库（见 `.gitignore`）。
