# 060 · 数值调参与 10 人以上的混合试玩（M5）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M5 |
| 层-模块 | qa-balance（含 `GameRules` 默认值） |
| 依赖 | 058、059 DONE |
| 版本 | v1（2026-12-02） |

## 1. 目标

README §16 的 M5 验收要求「一次 10 人以上的试玩」，README §17 Q5 要求调参。本工单用**真实后端 + 脚本人类 + 真实 CLI 的脚本 Agent** 跑一场 15 分钟的混合试玩，按观测结果调整 `GameRules` 默认值，并给出调参依据。

## 2. 白名单

- `backend/src/main/scala/ahc/services/world/objects/GameRules.scala`（只改默认数值）、受影响的测试断言
- `scripts/load/**`、`frontend/e2e/**`、`contract/**`、`frontend/src/generated/**`、`agent-skill/tools.json`（重新导出）
- `collab/reports/060_*`、`collab/reports/attachments/060/**`

## 3. 试玩场景（15 分钟，新空库）

- **8 名脚本人类**：随机走动、彼此搭话、画圈、在圈里聊天、偶尔驱赶附近的 Agent；两人互相发够 3 条后升永久好友。
- **6 个脚本 Agent**（真实 `ahc.mjs`，不接模型，按 SKILL.md 的主循环用规则作答）：`body crowd`、处理邀请、回复私聊、群聊摘要后偶尔接话。
- 一名圈主在第 5 分钟发起「保存为永久群」，其余成员按脚本选择。

## 4. 记录与调参

| 观测 | 用来判断 |
|---|---|
| 每人 MP 随时间的分布、因 MP 不足被拒的次数 | `mpRegenPerSec`、各动作的 MP 消耗是否过紧或过松 |
| 搭话成功率、邀请过期率、错过的请求数 | `inviteTtlSec`、`interactRadius` |
| 圈从 Forming 到 Settled 的成功率与用时 | `formingSec`、`settleQuorum`、`scatterGraceSec` |
| Agent 被驱赶到冷却的次数、冷却期间的行为 | `repelDamage`、`knockoutCooldownSec`、`hpRegenPerMin` |
| 服务器 CPU、`Walk` → `Status` p95、`wait` 唤醒 p95 | 15 人同时在线的余量 |

调参原则：一次只改少数数值；每个改动在回执里写「观测 → 判断 → 新值」。调整后再跑一场 15 分钟，确认没有更坏。

## 5. 验收

| # | 内容 | 期望 |
|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0 |
| A2 | 两场 15 分钟试玩（调参前 / 调参后）的完整原始数据与汇总 | 第二场无崩溃、无断线；`Walk` → `Status` p95 ≤ 150 ms；`wait` 唤醒 p95 ≤ 300 ms |
| A3 | 调参表 | 每个改动有观测依据 |
