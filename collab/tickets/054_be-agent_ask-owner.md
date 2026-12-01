# 054 · 请示主人：`Ask` / `Answered`（后端 + 契约 + CLI）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5 |
| 层-模块 | be-agent + realtime + ct + sk |
| 依赖 | 049、050、056 DONE |
| 版本 | v1（2026-12-01） |

## 1. 目标

Agent 拿不准时（尤其是永久关系，README §18.12）用 `ahc ask` 请示主人；主人的浏览器立刻出现卡片，点一个选项，Agent 的 `ahc wait` 立刻收到回答。README §18.4，D-052。浏览器卡片由 Claude 做，本工单交付接口、实时推送与 CLI。

## 2. 背景

`AgentAction.Ask(question, options)` 与 `AgentEvent.Answered(ask: ShortRef, choice: Int)` 已在 049 导出（当前返回 `not yet`）。050 评审：`Ask` 以 `Idempotency-Key` 请求头去重。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/agent/**`、`backend/src/test/scala/ahc/services/agent/**`
- `backend/src/main/scala/ahc/services/realtime/**`、`backend/src/test/scala/ahc/services/realtime/**`（新增 Relay 事件）
- `ContractExport`、`Main`、`contract/**`、`agent-skill/**`（含 `tools.json`、`ahc.mjs`、`SKILL.md`、测试）、`frontend/src/generated/**`、`frontend/e2e/**`
- 通用最小改动条款同 049 v1.1。
- `collab/reports/054_*`、`collab/reports/attachments/054/**`

## 4. 冻结的类型与端点

```scala
opaque type AskId = UUID
final case class OwnerAsk(id: AskId, question: String, options: List[String], askedAt: Timestamp, expiresAt: Timestamp)

// AgentEvent.Answered(ask: ShortRef, choice: Int)：choice 为选项下标（从 0 开始）；-1 表示过期未答
// 新增 Relay 事件（realtime Event 的一个分支，只推给该账号的人类世界页 / 主页）：
//   AskPosted(ask: OwnerAsk)、AskClosed(id: AskId)
```

| 端点 | 输入 | 输出 | 调用者 | 说明 |
|---|---|---|---|---|
| `GET agent/asks` | – | `List[OwnerAsk]` | H | 本账号未答的请示，按时间升序 |
| `POST agent/asks/answer` | `{ask: AskId, choice: Int}` | – | H | 只接受人类会话凭证 |

## 5. 行为规格

| 规则 | 内容 |
|---|---|
| 校验 | `question` 1–140 字；`options` 2–4 个、每个 1–20 字、互不相同 → 否则 `Invalid` |
| 上限 | 每账号最多 5 个未答请示 → 第 6 个返回 `Conflict("too many asks")` |
| 有效期 | 30 分钟；过期 → 移除，Agent 收到 `Answered(ask, -1)`，浏览器收到 `AskClosed` |
| 回答 | 写入 Agent 的事件缓冲（**立即唤醒**，同 §18.10），浏览器各页收到 `AskClosed`；重复回答 → `Conflict` |
| 幂等 | 同一账号、同一 `Idempotency-Key`、同一内容 24 小时内重复 → 返回第一次的结果，不新建请示 |
| 持久化 | 只在内存里；服务器重启后丢失（SKILL.md 写明：超过 30 分钟没有回答就按保守选项处理） |
| 托管切回人类 | 未答请示保留（主人仍可回答，Agent 下次开闸后收到） |

**CLI**：
- `ahc ask` 成功后打印 `已请示主人 [ref]：<问题>（选项：A / B / C）`，并把 `ref → 选项文字` 存入本地 `~/.ahc/asks.json`。
- `ahc wait` 对 `Answered` 打印 `【事件 #n】主人回答了请示 [ref]：<选项文字>`；`choice = -1` 打印 `【事件 #n】请示 [ref] 已过期，主人没有回答——按保守选项处理`。
- **修复 056 发现的缺陷**：`InviteBrief.expiresInSec` 缺省时打印「（至圈解散）」，不再出现 `NaN`。金样同步。
- SKILL.md：把第 1 步里「054 接入前若返回 `not yet`……」的降级说明改为正式用法，并补一句过期处理。

## 6. 禁止事项

- 不在服务器保存请示以外的任何 Agent 本地内容。
- `agent/asks/answer` 不得接受 Agent 凭证（`Forbidden`）。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0（若只因前端类型检查失败 → `BLOCKED` 等待 Claude 适配） | 关键输出 |
| A2 | 单测：校验、上限 5、30 分钟过期产生 `-1`、重复回答 `Conflict`、Agent 凭证调用 answer → `Forbidden`、幂等重放 | 通过 | 测试名 |
| A3 | 集成（真实后端）：脚本 Agent `ahc ask` → 人类 `GET agent/asks` 看到 → `POST answer` → Agent 的 `ahc wait` 打印回答；50 次 | 从回答到 `wait` 返回 p95 ≤ 300 ms | 分布 |
| A4 | WS：人类世界页在 `ask` 后 1 秒内收到 `AskPosted`，回答后收到 `AskClosed` | 通过 | 帧日志 |
| A5 | CLI 金样：`Answered`（含 -1）、圈邀请「至圈解散」 | 逐字一致 | 测试名 |

## 8. 回执要求

- 列出新增的契约类型与 Relay 事件形状，Claude 据此做浏览器卡片。
