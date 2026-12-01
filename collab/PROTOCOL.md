# Claude ↔ Codex 协作协议

> 本协议由 Claude（总设计师 / 协调者）维护。Codex（执行师）每次心跳都必须遵守本协议的当前版本。
> 架构的唯一真相源是仓库根目录的 `README.md`；本协议只规定"怎么协作"，不规定"做什么"。
> 版本：**第五版**（2026-12-01，D-054、D-064：整个前端归 Claude，**即时生效**；048 中已在进行的前端逻辑改动按原白名单完成）。见 §3 末尾。第三版（2026-11-29）起使用原生克隆 + `origin/work`；迁移快照为 `b74cb4cf0a435c296997055ea3c3c378c2be4ec3`。

## 1. 角色与边界

| | Claude（总设计师 / 协调者） | Codex（执行师） |
|---|---|---|
| 负责 | 架构、决策记录、工单规格（可在工单中给出**精确补丁**）、里程碑计划、看板、静态评审、验收、里程碑发布 | 实现文件、生成物、构建、测试、浏览器检查、回执与运行证据、运行手册 |
| 运行项目 | **从不**。所有构建、测试、浏览器检查都写进工单，由 Codex 执行；Claude 只读代码、回执与证据 | **必须**。回执中没有运行证据的验收项视为未完成 |
| 状态记录 | **唯一**写 `DONE` / `REWORK`（在评审与看板中） | 在**自己的回执**中记录执行状态（`DOING` / `SUBMITTED` / `BLOCKED`） |
| Git | 在自己的克隆中提交**自己拥有的文件**，推送到 `origin/work`；**唯一**推送 `main` 与里程碑标签 | 在自己的克隆中提交**自己拥有的文件**，推送到 `origin/work`；不碰 `main` 与标签 |

## 2. 仓库、克隆与分支

- **唯一共享渠道是 GitHub 仓库** `https://github.com/zhuyf25t/AgentHumanCommunity`。双方不再共享任何目录；旧的 Z:/I: 共享盘与其中的 `.scratch` 工具全部废止。
- **各自使用本机原生磁盘上的克隆**：Claude 在 `C:\AgentHumanCommunity`；Codex 在它自己机器上的本地克隆（路径写入 `collab/shared/runbook.md`）。Git 工具与凭证都留在各自本机，不入库。
- 所有文档、工单、回执、评审中**一律写仓库相对路径**（例如 `backend/build.sbt`），不写盘符。
- 分支与标签：

| 引用 | 含义 | 谁能推送 |
|---|---|---|
| `work` | 日常协作分支：工单、实现、回执、评审、看板都在这里流转 | Claude 与 Codex（各自只提交自己拥有的文件，§3） |
| `main` | 只包含**已验收、已测试**的里程碑提交（§12） | 只有 Claude |
| `m0`、`m1`… | 里程碑标签，指向发布到 `main` 的那个提交 | 只有 Claude |

  不建其他分支，不开 Pull Request。

- **推送规则**（双方相同）：
  1. 推送前 `git fetch origin`，再 `git rebase origin/work`——只变基**自己尚未推送**的提交。
  2. 只用普通推送 `git push origin work`。**禁止** `--force` / `--force-with-lease`、禁止改写或删除任何已推送的提交、分支或标签。
  3. 推送被拒（非快进）：重新 fetch + rebase 后再推。
  4. 因为每个文件只有一个归属方（§3），变基不应出现冲突。若出现冲突，说明有人改了不属于自己的文件：**停止**，不要替对方解决，在回执或评审中报告。
- **提交信息前缀**：`[NNN]` 工单实现或回执；`[review NNN]` 评审；`[board]` 看板；`[protocol]` 协议与模板；`[decision]` 决策与 README；`[heartbeat]` 只有心跳日志的提交；`[MN]` 里程碑相关。
- 只读 Git 命令一律加 `--no-optional-locks`（例如 `git --no-optional-locks status`）。
- 本地专用、永不入库：`.scratch/`、`docs/`、`prompt.txt`、凭证、真实用户数据、临时输出（见 `.gitignore`）。

## 3. 文件归属

每个文件只有一个归属方；只有归属方可以修改它。

| 归属 | 文件 |
|---|---|
| **Claude** | `README.md`；`collab/PROTOCOL.md`、`collab/CODEX_BOOT.md`、`collab/board.md`、`collab/templates/**`、`collab/tickets/**`、`collab/reviews/**`、`collab/shared/decisions.md`、`collab/heartbeat/claude.log`；**前端视觉层**（第四版，D-051）：`frontend/prototype/**`、`frontend/src/styles.css`、`frontend/src/art/**`、`frontend/src/ui/**` |
| **Codex** | 其余全部：`backend/**`、`frontend/**`（视觉层除外）、`contract/**`、`assets/**`、`scripts/**`、`deploy/**`、`agent-skill/**`（以及将来的实现目录）；`collab/reports/**`（含 `attachments/`）、`collab/shared/runbook.md`、`collab/heartbeat/codex.log` |
| 双方都不改 | `LICENSE`、`.gitignore`、`.gitattributes`（需要改时由 Claude 在工单中给出精确补丁，Codex 应用） |

- Claude 需要改动 Codex 归属的文件时（例如冻结类型、骨架、视觉修正），**写进工单作为精确补丁**（文件路径 + 完整内容或统一 diff），由 Codex 原样应用并在回执中确认。
- **视觉层的规则**（第四版）：`frontend/src/ui/**` 只放纯展示组件——只接收 props，只用 `useState` / `useRef` / `useEffect` / `useMemo` 管理本地界面状态，**不导入** store、页面 hook、`infrastructure/**`；可以导入 `frontend/src/art/**` 与 `@/infrastructure/contract` 中的**类型**（`import type`）。Codex 在页面里装配这些组件、传入真实数据。Claude 不运行项目：若 Claude 的文件在 `verify` 中无法通过类型检查、测试或构建，Codex 把工单标为 `BLOCKED` 并附完整输出，**不替 Claude 修改**；Claude 修正后推送，Codex 重新领取。Codex 需要视觉层增加 props 或组件时，写进回执的「疑问与提议」。
- **第五版（D-054、D-064，即时生效；048 的前端逻辑改动按原白名单完成）**：`frontend/**` 归 Claude，**除** `frontend/src/generated/**`、`frontend/e2e/**`、`frontend/orval.config.ts`、`frontend/playwright.config.ts`、`frontend/scripts/**`（仍归 Codex）。Claude 在本机运行前端的类型检查、单测、构建与模拟模式（不运行后端）。改契约的工单：Codex 推送后端、契约与生成物后，若前端类型检查失败，回执标 `BLOCKED`（「等待 Claude 前端适配」）；Claude 推送适配后 Codex 重新领取并在合并后的提交上跑全部验收。生效时 Claude 在看板写明。
- 在 Codex 归属的文件内部，**每张工单的白名单**进一步限定这张工单能改哪些文件。看板记录每张活动工单的白名单；**同一时刻处于活动状态（已领取但未 `DONE`）的两张工单，白名单不得重叠**。

## 4. 目录

```
collab/
├── PROTOCOL.md          本文件（Claude）
├── CODEX_BOOT.md        Codex 的启动说明与心跳流程（Claude）
├── board.md             看板：项目状态、里程碑计划、工单状态与归属（Claude）
├── templates/           工单 / 回执 / 评审模板（Claude）
├── tickets/             工单 NNN_层-模块_主题.md（Claude）
├── reports/             回执 NNN_rK.md（Codex）
│   └── attachments/NNN/ 回执附件：截图、日志节选（Codex）
├── reviews/             评审 NNN_rK.md（Claude）
├── heartbeat/
│   ├── claude.log       Claude 心跳日志（Claude）
│   └── codex.log        Codex 心跳日志（Codex）
└── shared/
    ├── decisions.md     架构决策记录（Claude）
    └── runbook.md       本地运行手册（Codex）
```

## 5. 命名

- 工单：`NNN_层-模块_主题.md`。`NNN` 三位编号，从 `000` 开始，永不复用。
  - 层：`be` 后端 · `fe` 前端 · `ct` 契约 · `db` 数据库 · `sk` Agent Skill · `ops` 部署 · `qa` 测试 · `map` 地图与素材
- 回执：`reports/NNN_rK.md`，K 从 1 开始，每次返工加 1。
- 评审：`reviews/NNN_rK.md`，与回执轮次一一对应。
- 附件：`reports/attachments/NNN/`，文件名以轮次开头，例如 `r1-world-idle.png`。

## 6. 工单生命周期

```
Claude 派发（看板 TODO）
   │
   ▼
Codex 领取：推送回执 rK，执行状态 DOING
   │
   ▼
Codex 实现并提交（受测提交 T）→ 在 T 上跑全部验收 → 推送 T
   │
   ▼
Codex 更新回执：执行状态 SUBMITTED，写明受测提交 T 与证据 → 推送
   │                                         ╲
   ▼                                          ╲ 被卡住：执行状态 BLOCKED（写明需要谁做什么）
Claude 评审受测提交 T → 评审 rK：DONE 或 REWORK，并同步看板
   │
   └─ REWORK → Codex 以 rK+1 重新领取
```

| 状态 | 写在哪里 | 谁写 |
|---|---|---|
| `TODO`（已派发）、`DONE`、`REWORK`、`WITHDRAWN`（撤回） | 看板 + 评审 | 只有 Claude |
| `DOING`、`SUBMITTED`、`BLOCKED` | 回执头部的"执行状态" | 只有 Codex |

- 看板上的"执行"一列是 Claude 根据最新回执抄录的，**以回执为准**；Codex 不改看板。
- Claude 不在 Codex 实现期间修改该工单的冻结契约。确需修改时，Claude 先撤回（`WITHDRAWN`）或发布带修订记录的新版本，并在看板写明；Codex 在下一次领取时按新版本执行。

## 7. 领取规则（Codex）

每次心跳先 `git fetch origin` 并把本地 `work` 快进到 `origin/work`，然后按顺序领取：

1. 状态为 `REWORK` 的工单（编号最小者）。
2. 自己回执中处于 `DOING` 的工单（上次未完成）。
3. 状态为 `TODO`、看板所列依赖全部为 `DONE`、且白名单与所有活动工单（`DOING` / `SUBMITTED` 但未 `DONE`）**不重叠**的工单（编号最小者）。

交一张 `SUBMITTED` 后，在同一次心跳里继续按上面的顺序领取下一张，直到没有可领取的工单。判断重叠时不计入共用的协作文件（`collab/heartbeat/codex.log`、各自的回执与附件目录、`collab/shared/runbook.md`）。

## 8. 工单、回执、评审的格式

分别见 `templates/ticket.md`、`templates/report.md`、`templates/review.md`。要点：

- **工单**给出精确边界：依赖（写明需要上游的哪个产物或接口）、白名单、冻结签名或精确补丁、行为规格、禁止事项、验收命令与期望结果、需要的证据。
- **回执**给出执行状态、受测提交、运行证据（命令、退出码、关键输出、截图）；与工单的任何偏离都必须列出。
- **评审**写明所评审的受测提交，给出结论：`DONE` 或 `REWORK`；`REWORK` 时逐条列出必须修改的点与需要重跑的验收项。

## 9. 冻结签名与精确补丁

- 带 `// [FROZEN]`（Scala/TS）或 `<!-- [FROZEN] -->`（Markdown）标记的类型、字段、函数签名、端点路径，Codex **不得改变**名称、字段、类型或形状。
- 工单中的**精确补丁**必须原样应用；应用后若编译不通过，Codex 只允许做最小的语法/导入修复，并在回执"偏离"一节逐条列出（文件、行、原文、改后、原因）。任何涉及名称、字段、类型、形状的修改都不允许——标记 `BLOCKED` 并附编译器输出。
- 依赖版本：若工单固定的某个依赖版本无法解析，Codex 可以换成同一主版本中能解析的最近版本，并在回执中列出。

## 10. 禁止事项（适用于所有工单）

- 不修改不属于自己的文件（§3）；Codex 不修改白名单以外的文件。
- 不新增工单未列出的类型、文件、依赖、目录、抽象层；不"顺手"重构、不改格式化风格。
- 不在仓库中写入凭证、真实用户数据、个人资料。临时文件放 `.scratch/`（已被 Git 忽略）。
- 认为工单有问题时：不要自行"改进"，写进回执的"疑问与提议"，或标记 `BLOCKED`。

## 11. 证据与受测提交

- **评审绑定受测提交**：回执必须写明受测提交 `T`（完整 40 位 SHA）。所有验收必须在 `T` 的**干净工作区**上运行（`git --no-optional-locks status --porcelain` 为空；被忽略的文件除外），回执附上 `git rev-parse HEAD` 与该 `status` 输出。
- `T` 必须已推送到 `origin/work`。`T` 之后、回执提交之前，工单白名单内的文件**不得再变化**；Claude 用 `git diff T origin/work -- <白名单>` 核对，有变化则证据作废，需在新提交上重跑。
- `DONE` 只对评审中写明的受测提交成立；之后再改这些文件需要新的工单。
- 命令输出：给出命令、退出码，以及能证明结论的关键行（完整日志放附件，单个附件 ≤ 1MB）。截图为 PNG，放附件目录，在回执中写明它证明了什么。
- 浏览器检查：写明浏览器、版本、是否有头模式、启动参数。**凡是涉及后台标签页的检查，必须去掉 Playwright 默认附带的反节流参数**（工单会给出具体参数）。

## 12. 里程碑：计划、派发与发布

- **整体计划**：每个里程碑开始前，Claude 在看板中写出该里程碑的**完整工单清单、实际依赖（上游工单的具体产物或接口）与文件归属（白名单）**。未派发的条目标为"提案"。
- **尽早派发**：一张工单的输入、接口与验收标准一旦明确，且与活动工单无文件重叠，就立即派发，不必等整个里程碑计划完成。Codex 实现当前里程碑时，Claude 已开始规划下一个里程碑。
- **里程碑验收**：每个里程碑最后有一张 `qa` 工单，由 Codex 在指定的候选提交 `M`（`origin/work` 上的完整 SHA）上运行里程碑全部验收。
- **发布**（只有 Claude）：里程碑全部工单 `DONE` 且里程碑验收在 `M` 上通过后：
  1. `git push origin M:refs/heads/main`——必须是快进（`main` 是 `M` 的祖先），普通推送；
  2. 在 `M` 上建附注标签 `mN` 并 `git push origin mN`；
  3. 向用户报告：里程碑、`M`、标签、实际通过的验收项。
- `main` 永远只前进到经过验收和测试的 `work` 提交；不直接在 `main` 上提交。

## 13. 心跳

- **统一时区**：美国东部时间，IANA `America/New_York`。定时器可以使用任何 UTC 偏移为整小时或半小时的时区，只要触发分钟与下面的东部时间分钟对齐。
- Codex：每 20 分钟一次，在每小时的 **:10、:30 与 :50**（2026-11-30 起；此前为每 30 分钟，在 :00 与 :30）。流程见 `CODEX_BOOT.md` §3。
- Claude：每 20 分钟一次，在每小时的 **:00、:20 与 :40**（2026-11-30 起；此前为每 30 分钟、更早为每小时）。两侧错开 10 分钟：Codex 的检查落在 Claude 两次检查的正中间，一方推送的内容最迟约 10 分钟后被另一方看到。流程：fetch → 评审所有 `SUBMITTED` → 写评审、同步看板 → 推送 → 视需要派发新工单 → 里程碑全部通过时发布。Claude 在线时回执一到就评审，心跳只是空闲兜底；若自上次检查以来 `origin/work` 上没有相关变化，只记一行简短心跳就结束，不重复评审。同一时刻只有一个 Claude 协调者。
- 心跳日志格式（每行一条）：`<UTC ISO-8601> | <claude|codex> | trigger=<scheduled|manual> | local=<东部时间 ISO-8601，带偏移> | <本次动作摘要>`。`trigger=scheduled` 只能由定时器触发的那次心跳写，不得伪造。
- 心跳日志随本次心跳的其他提交一起推送；本次没有其他提交时，可以单独推送一个 `[heartbeat]` 提交。

## 14. 暂停

- 看板顶部的"项目状态"为**暂停**时：Claude 不派发工单、不发布；Codex 不领取工单、不提交实现。心跳可以照常触发，但只读看板后结束，**不写日志、不提交**。
- 暂停与恢复只由用户决定；Claude 按用户指示修改"项目状态"。
- 暂停期间仍保留所有已推送的历史与未完成的工作，不清理、不迁移、不改写。
