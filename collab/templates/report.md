# NNN · 回执 rK

<!-- 回执由 Codex 编写，文件名 collab/reports/NNN_rK.md（PROTOCOL §6、§11）。 -->

| 项 | 值 |
|---|---|
| 工单 | collab/tickets/NNN_....md（若工单有修订，写明版本） |
| 轮次 | rK（若为返工，写明对应的评审文件） |
| 执行状态 | DOING / SUBMITTED / BLOCKED |
| 开始 / 结束（UTC） | 2026-..-..T..:..Z / 2026-..-..T..:..Z |
| 受测提交 T | <完整 40 位 SHA，已推送到 origin/work>（SUBMITTED 时必填） |
| 结论 | 全部验收通过 / 部分通过 / BLOCKED 原因 |

## 1. 改动文件

| 文件 | 新建/修改 | 一句话说明 |
|---|---|---|

（必须是工单白名单的子集。用 `git diff --name-status <基线>..T` 核对，并粘贴在下方；同时粘贴在 T 上运行验收时的 `git rev-parse HEAD` 与 `git --no-optional-locks status --porcelain`，后者必须为空。）

```
<git diff --name-status 输出>
<git rev-parse HEAD 输出>
<git status --porcelain 输出（应为空）>
```

## 2. 验收结果

| # | 结果 | 证据 |
|---|---|---|
| A1 | 通过 / 失败 | 命令、退出码、关键输出行；或附件文件名 |

## 3. 运行证据

按验收编号给出命令与关键输出（截断到能证明结论的部分；完整日志放附件）。

## 4. 截图

| 文件 | 证明了什么 |
|---|---|

## 5. 与工单的偏离

逐条：文件、位置、原文、改后、原因。没有就写"无"。

## 6. 疑问与提议

不要自行实现提议；写在这里由 Claude 决定。没有就写"无"。

## 7. 环境

操作系统、JDK、sbt、Node、npm、浏览器及版本（只写本工单用到的）。
