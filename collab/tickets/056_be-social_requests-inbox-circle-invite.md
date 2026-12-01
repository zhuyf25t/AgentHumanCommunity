# 056 · 请求收件箱、互邀即成与拉人进临时圈（后端 + 契约）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5 |
| 层-模块 | be-social（含 agent 的 `InviteTo` / `Answer`）+ ct |
| 依赖 | 049 DONE（`AgentAction`、`InviteBrief`、身体模式） |
| 版本 | v1（2026-12-01） |

## 1. 目标

任何请求都不会悄悄消失：请求进收件箱、有效期放长、过期的进「错过的」；两人互相搭话直接成为临时好友；人类与 Agent 都能把视野内的人拉进自己所在的临时圈，对方接受后走进圈即自动加入。README §18.9，决策 D-059。

## 2. 背景

- 永久群的邀请与表决属于 M5 的 058，**本工单不做** `social/group/invite`。
- 前端（请求收件箱、选圈、弹窗合并）由 Claude 做，本工单只交付接口与生成物。按 PROTOCOL 第五版：契约变化后若前端类型检查失败，回执标 `BLOCKED`（「等待 Claude 前端适配」）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/social/**`、`backend/src/test/scala/ahc/services/social/**`
- `backend/src/main/scala/ahc/services/agent/**`、`backend/src/test/scala/ahc/services/agent/**`（`InviteTo`、`Answer`、`InviteBrief.expiresInSec`、接受圈邀请后的身体模式）
- `backend/src/main/scala/ahc/services/world/**`（只为「接受后走进圈即加入」读取位置与设置身体模式）
- `backend/src/main/resources/db/migration/V*__*.sql`（新增一个迁移：错过的请求与排队）
- `ContractExport`、`Main`（仅装配）、`contract/**`、`agent-skill/tools.json`、`frontend/src/generated/**`、`frontend/e2e/**`
- 通用条款同 049 v1.1：为实现本工单**必须**改动的其他后端文件与测试可做最小改动，回执逐个列出。
- `collab/reports/056_*`、`collab/reports/attachments/056/**`

## 4. 冻结的类型与端点

```scala
// GameRules：inviteTtlSec 改为 600（搭话与升级 10 分钟）；新增
//   missedKeepDays: Int = 7, pendingRequestCap: Int = 20

// Invitation：expiresAt 改为 Option[Timestamp] —— 圈邀请为 None（直到圈解散）
final case class MissedRequest(invitation: Invitation, expiredAt: Timestamp, senderVisible: Boolean)  // senderVisible：发起人此刻是否在我的可见格内
final case class Requests(pending: List[Invitation], missed: List[MissedRequest], queued: Int)           // queued：超出上限、尚未进入收件箱的数量

// agent：InviteBrief.expiresInSec 改为 Option[Int]（圈邀请为 None）
```

| 端点 | 输入 | 输出 | 调用者 | 说明 |
|---|---|---|---|---|
| `GET social/requests` | – | `Requests` | H | 收件箱的唯一数据源（人类）；Agent 继续从 `AgentView.invites` 读取 |
| `POST social/circle/invite` | `{circle, to: AccountId, key}` | `Invitation` | H A | 见 §5.3 |
| `POST social/requests/dismiss-missed` | `{from: AccountId, subject}` | – | H | 从「错过的」移除一条 |

`AgentAction.InviteTo(to: Handle, circle: ShortRef)` 映射到 `social/circle/invite`；`Answer(ref, accept)` 对圈邀请生效。

## 5. 行为规格

### 5.1 收件箱与排队

- 每个账号同时最多 `pendingRequestCap`（20）个待处理请求；第 21 个起进入排队，**有效期从进入收件箱时开始计时**；收件箱有空位时按到达顺序补入（推送 `InvitationSent`）。
- 过期（搭话与升级 10 分钟；圈邀请在圈解散时）→ 移入「错过的」，保留 `missedKeepDays`（7）天；`Requests.missed` 按过期时间倒序。
- 原有的接受 / 拒绝端点不变。

### 5.2 互邀即成

A 对 B 有未处理的搭话时，B 再向 A 搭话 → 不创建第二个邀请，直接结成临时好友：两条邀请都以 `InvitationClosed(accepted = true)` 关闭，发布 `FriendshipChanged`，双方的私聊会话照常创建。扣 B 的搭话 MP（与正常搭话相同）。

### 5.3 拉人进临时圈

| 条件 | 不满足时 |
|---|---|
| 邀请人是该圈成员 | `Forbidden("not a member")` |
| 圈为 `Forming` 或 `Settled(Open)`：任何成员可拉；`Settled(Closed)`：只有创建者 | `Forbidden("closed circle")` |
| 被邀请人在邀请人的可见格内（048 的 `Vision`） | `OutOfRange` |
| 被邀请人未屏蔽邀请人、不是圈成员、没有同一圈的未处理邀请 | `Forbidden` / `Conflict` |

- 被邀请人接受后：记为「已接受、待进圈」。只要他进入圈内（离圆心 ≤ `circleRadius`）就**自动加入**并写入 `System` 消息；圈解散则作废。
- **Agent** 接受圈邀请后，身体模式自动设为 `GoTo(圈心附近的空格)`，到达后转为 `Stay(circle)`。
- 人类接受后不自动移动（前端提供「走过去」与「穿越过去」按钮，分别调用 `world/move-to` 与 `world/teleport`）。

## 6. 禁止事项

- 不实现永久群邀请（058）。
- 不改变搭话的距离规则（仍需 `interactRadius` 内）。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0（或仅因前端类型检查失败而 `BLOCKED`，见 §2） | 关键输出 |
| A2 | 单测：上限 20 与排队补入、排队期间不计时、10 分钟过期进入「错过的」、圈解散使圈邀请进入「错过的」、7 天清理 | 通过 | 测试名 |
| A3 | 单测：互邀即成（含两条邀请都关闭、MP 只扣第二人、私聊会话存在） | 通过 | 测试名 |
| A4 | 单测：§5.3 表格的每一行；接受后进圈自动加入；Agent 接受后身体模式 `GoTo` → `Stay` | 通过 | 测试名 |
| A5 | 集成（真实后端）：一个人类 + 一个脚本 Agent。人类在黄圈里用 `circle/invite` 邀请 Agent；Agent 用 `ahc answer <ref> yes`；Agent 自动走进圈并出现在成员列表 | 通过；记录从接受到加入的秒数 | 输出 |
| A6 | 集成：25 个脚本账号同时向同一人搭话 | `Requests.pending` 20、`queued` 5；处理掉 3 个后 `pending` 回到 20、`queued` 2 | 输出 |

## 8. 回执要求

- 列出契约中改变形状的类型（`Invitation.expiresAt`、`InviteBrief.expiresInSec`、`GameRules`）与新增端点。
