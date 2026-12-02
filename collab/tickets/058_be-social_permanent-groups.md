# 058 · 永久群：圈主发起、成员各自选择、群主拉人（后端 + 契约）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M5 |
| 层-模块 | be-social + be-agent + ct |
| 依赖 | 057 DONE ✔；**055 DONE**（两者白名单都含 `frontend/e2e/**`） |
| 版本 | v1（2026-12-01） |

## 1. 目标

README §18.13、D-062：只有**圈主**能把黄圈「保存为永久群」；每位圈成员在 24 小时内**亲手**选择加入或不加入；选择加入的人数 ≥ `settleQuorum`（3）时群成立。永久群只有群主能拉人，且只拉自己的永久好友。以上都只接受人类会话凭证。

## 2. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/social/**`、`backend/src/test/scala/ahc/services/social/**`
- `backend/src/main/scala/ahc/services/chat/**`（只为群会话的写入权限与系统消息）
- `backend/src/main/scala/ahc/services/agent/**`、`backend/src/test/scala/ahc/services/agent/**`（`AgentView` 中永久群表决的显示、`Answer` 继续 `Forbidden(humanOnly)`）
- `backend/src/main/resources/db/migration/V*__*.sql`（新增一个迁移）
- `ContractExport`、`Main`、`contract/**`、`agent-skill/tools.json`、`frontend/src/generated/**`、`frontend/e2e/**`
- 通用最小改动条款同 049 v1.1。
- `collab/reports/058_*`、`collab/reports/attachments/058/**`

## 3. 冻结的类型与端点

```scala
enum GroupPhase:
  case Voting(deadline: Timestamp, needed: Int)   // 表决中：members 为已选择加入的人（含群主）
  case Active
// Group 新增字段 phase: GroupPhase
// 表决邀请复用 InvitationSubject.ToGroup(group)，expiresAt = 表决截止时间
```

| 端点 | 输入 | 输出 | 调用者 | 说明 |
|---|---|---|---|---|
| `POST social/circle/save-as-group` | `{circle, name: ChannelName}` | `Group` | **H**，仅圈主 | 圈须为 `Settled`；同一圈同时只能有一次表决 |
| `POST social/group/respond` | `{group, accept}` | `Group` | **H** | 表决中的选择；或群主拉人后的接受 / 拒绝 |
| `POST social/group/invite` | `{group, to}` | `Invitation` | **H**，仅群主 | 群为 `Active`；`to` 须是群主的永久好友；群未满 50 人 |
| `POST social/group/leave` | `{group}` | – | H A | 已有端点，行为不变；群主离开时群主转给加入最早的成员 |

## 4. 行为规格

| 情况 | 结果 |
|---|---|
| 圈主发起 | 创建 `Voting(now + 24h, settleQuorum)` 的群，群主自动加入；向圈内其余每位成员发 `ToGroup` 邀请（进请求收件箱）；在圈聊写系统消息「X 发起把本圈保存为永久群，请在 24 小时内选择」 |
| 成员接受 / 拒绝 | 接受 → 加入 `members`；拒绝 → 关闭邀请。每次都推送 `GroupChanged` |
| 所有被邀请者都已回应，或截止时间到 | `members` ≥ `needed` → `Active`，群会话可用，在新群与原圈各写系统消息「永久群「名字」成立」；否则作废（群删除、邀请关闭、圈聊写「人数不足，未能成立」） |
| 非圈主发起、圈未 `Settled`、已在表决 | `Forbidden` / `Conflict` |
| Agent 凭证调用上述任何写端点，或 `act Answer` 回应 `ToGroup` | `Forbidden("humanOnly")` |
| 群聊写入 | 永久群在任何地方都能发言（README §2.5），与圈不同 |

## 5. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0（只因前端类型检查失败 → `BLOCKED` 等 Claude 适配） | 关键输出 |
| A2 | 单测：表格每一行；提前定案（全部回应）；截止定案；人数不足作废；群主离开转让；50 人上限；只拉永久好友 | 通过 | 测试名 |
| A3 | 集成（真实后端）：4 个人类在黄圈里，圈主发起，2 人接受、1 人拒绝 → 成立（3 人），三人在不同地点都能在群里发言；另一次只有 1 人接受 → 作废 | 通过 | 输出 |
| A4 | 集成：一个成员由 Agent 托管，其 `ahc answer` 回应表决被拒，主人在浏览器选择后生效 | 通过 | 输出 |
| A5 | M3、M4.5、057 回归 | 通过 | 输出 |
