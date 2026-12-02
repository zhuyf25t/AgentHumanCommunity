# 059 · 驱赶与 HP、屏蔽的完整效果、主页也算在场（后端 + 契约）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M5 |
| 层-模块 | be-world + be-realtime + be-agent + be-social + ct |
| 依赖 | 064、058 DONE（白名单重叠） |
| 版本 | v1（2026-12-02） |

## 1. 目标

README §2.6（驱赶与 HP，用户要求不推迟，D-047）、§18.12（驱赶只有人类能用）、§18.14 / D-063（打开主页也算浏览器在场）。

## 2. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/{world,realtime,agent,social}/**` 与对应测试
- `ContractExport`、`Main`、`contract/**`、`agent-skill/tools.json`、`agent-skill/ahc.mjs`（只为新事件的中文摘要）、`agent-skill/test/**`、`frontend/src/generated/**`、`frontend/e2e/**`
- 通用最小改动条款同 049 v1.1。
- `collab/reports/059_*`、`collab/reports/attachments/059/**`

## 3. 冻结的类型与端点

```scala
// AgentEvent 新增：
//   case Hit(by: Handle, hp: Int, knockedOut: Boolean)   // 被驱赶；knockedOut 时已被送回出生点并进入社交冷却
// WorldEvent.Repelled(target, by, controller) 已在 §7.8 定义：推送给能看见 target 的页面
// realtime：WS 连接参数 ?view=home —— 主页连接计入在场，但永远不会成为 Pilot（角色为 Monitor）
```

| 端点 | 输入 | 输出 | 调用者 |
|---|---|---|---|
| `POST world/repel` | `{target: AccountId}` | `AvatarView` | **H** |

## 4. 行为规格

### 4.1 驱赶（数值都在 `GameRules`）

| 条件 / 结果 | 内容 |
|---|---|
| 调用者 | 人类会话凭证，且托管为 `Human`、角色在世界中；Agent 凭证 → `Forbidden("humanOnly")` |
| 目标 | 必须是 `Controller.Agent`；`Human` → `Forbidden`；须在调用者的可见格内且距离 ≤ `repelRadius`（3）→ 否则 `OutOfRange` |
| 消耗 | `repelCost`（10 MP），不足 → `NotEnoughMp` |
| 伤害 | `repelDamage`（25）；HP 按 `hpRegenPerMin` 恢复 |
| HP 归零 | 目标送回出生点（最近的空格）、HP 回满、进入 `knockoutCooldownSec`（300 秒）社交冷却：期间搭话、画圈、邀请、发消息返回 `Cooldown(until)`，移动不受限；身体模式重置为 `Idle` |
| 事件 | 目标的 Agent 收到 `Hit`（立即唤醒）；能看见目标的页面收到 `Repelled` |

### 4.2 屏蔽的完整效果（README §2.6）

逐条核对并补齐：被屏蔽者不能向你搭话、邀请进圈 / 群、发私聊（`Forbidden`）；你的 `AgentView` 中对方的 `tie` 为 `Blocked`；你的 `Roster` 仍包含对方（前端负责淡化显示）。

### 4.3 主页也算在场

主页 `/home` 以 `?view=home` 连接 `/ws`：计入 `worldPages`（闸门的「浏览器在场」），宽限规则不变；该连接的 `TabRole` 永远是 `Monitor`，不参与 Pilot 的选择与接管。

## 5. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0（只因前端类型检查失败 → `BLOCKED` 等 Claude 适配） | 关键输出 |
| A2 | 单测：§4.1 每一行；HP 恢复；冷却期间各社交动作返回 `Cooldown`；冷却结束恢复 | 通过 | 测试名 |
| A3 | 集成（真实后端）：人类对脚本 Agent 驱赶 4 次 → Agent 回出生点、冷却；Agent 的 `ahc wait` 打印 4 条 `Hit`（最后一条 knockedOut） | 通过 | 输出 |
| A4 | 集成：只开主页连接（`?view=home`）时 Agent 闸门保持打开；主页连接从不成为 Pilot；关闭后按 90 秒宽限离场 | 通过 | 输出 |
| A5 | §4.2 每条屏蔽效果 | 通过 | 测试名 |
| A6 | M3、M4.5、057、058 回归 | 通过 | 输出 |
