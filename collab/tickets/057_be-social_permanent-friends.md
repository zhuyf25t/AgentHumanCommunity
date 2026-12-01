# 057 · 永久好友：门槛、双方本人确认、只接受人类凭证（后端 + 契约）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | **M5**（可以在 M4.5 发布前开始；M4.5 的候选提交 M 由 Claude 另行指定，不受影响） |
| 层-模块 | be-social + be-agent + ct |
| 依赖 | 056 DONE |
| 版本 | v1（2026-12-01） |

## 1. 目标

「临时的事可以交给 Agent，永久的关系必须本人确认」（README §18.12–18.13，D-061、D-062）。临时好友双方**各**发过至少 3 条私聊消息后才能升级；升级的发起与接受都只接受人类会话凭证；前端能看到升级进度。

## 2. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/social/**`、`backend/src/test/scala/ahc/services/social/**`
- `backend/src/main/scala/ahc/services/chat/api/**`（只新增「某会话中某账号发了几条」的只读查询）
- `backend/src/main/scala/ahc/services/agent/**`、`backend/src/test/scala/ahc/services/agent/**`（Agent 回应 `Promote` → `Forbidden`）
- `backend/src/main/scala/ahc/services/world/objects/GameRules.scala`（新增一个字段）
- `ContractExport`、`Main`、`contract/**`、`agent-skill/tools.json`、`frontend/src/generated/**`、`frontend/e2e/**`
- 通用最小改动条款同 049 v1.1。
- `collab/reports/057_*`、`collab/reports/attachments/057/**`

## 3. 冻结的类型

```scala
// GameRules 新增：promoteMinMessagesEach: Int = 3
final case class PromoteProgress(mine: Int, theirs: Int, needed: Int)   // 各自在这段私聊里发出的玩家消息数（不含系统消息；人类与 Agent 凭证都算）
// Friendship 新增字段：progress: Option[PromoteProgress] —— 仅 Temporary 时给出
```

## 4. 行为规格

| 情况 | 结果 |
|---|---|
| `POST social/friend/promote`，双方未都达到 `needed` | `Conflict("notEligible")` |
| 达到门槛，人类发起 | 照旧创建 `Promote` 邀请（10 分钟），对方收件箱可见 |
| 对方人类接受 | 成为永久好友（照旧） |
| **Agent 凭证**调用 `promote`，或用 `act Answer` 回应 `Promote` 邀请 | `Forbidden("humanOnly")`；Agent 应改用 `ahc ask` 请示 |
| 临时好友过期 | 进度随关系一起消失 |
| `social/relations` | 每个临时好友带 `progress`；有新消息时 Relay 照旧触发前端刷新 |

## 5. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0（只因前端类型检查失败 → `BLOCKED` 等 Claude 适配） | 关键输出 |
| A2 | 单测：计数只算该私聊里的玩家消息；2/3 时 `notEligible`；3/3 后可发起；Agent 凭证发起与回应均 `Forbidden`；过期后无进度 | 通过 | 测试名 |
| A3 | 集成（真实后端）：两个人类各发 3 条 → `relations` 中进度为 3/3 → 一方发起、另一方接受 → 永久好友；同场景中一方的 Agent 用 `ahc answer` 回应被拒 | 通过 | 输出 |
| A4 | M3、M4.5 的好友与私聊回归 | 通过 | 输出 |
